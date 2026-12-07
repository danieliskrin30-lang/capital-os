import { almatyDate,execute,exportSnapshot,notificationCandidates,parseBotInput,restoreSnapshot } from '../index.js';
import type {FinancialSnapshot,Operation} from '../index.js';
import { briefMoney } from '../core/automation.js';
import { fromWire } from '../core/money.js';
import { digest,newSession } from './auth.js';
import { validateTransition } from './validation.js';

type Rpc=(name:string,data:Record<string,unknown>)=>Promise<Record<string,unknown>>;
type Bot=(method:string,body:Record<string,unknown>)=>Promise<'sent'|'retry'|'unknown'|'failed'>;
type Update={message?:{message_id:number;text?:string;from?:{id:number};chat:{id:number;type:string}};callback_query?:{
  id:string;from:{id:number};data?:string;message?:{message_id:number;chat:{id:number;type:string}}}};
const stamp=(now:Date)=>{
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Almaty',hour:'numeric',minute:'numeric',hourCycle:'h23'}).formatToParts(now);
  const day=almatyDate(now);
  return {day,hour:Number(parts.find(p=>p.type==='hour')?.value),minute:Number(parts.find(p=>p.type==='minute')?.value),
    weekday:new Date(day+'T00:00:00Z').getUTCDay()};
};
export function botAutomation(rpc:Rpc,telegram:Bot,allowed:ReadonlySet<string>,appUrl:string) {
  const send=(id:number,text:string,more:Record<string,unknown>={})=>telegram('sendMessage',{chat_id:id,text,...more});
  const open={inline_keyboard:[[{text:'Открыть CAPITAL OS',web_app:{url:appUrl}}]]};
  const session=async(id:number,run:(token:string)=>Promise<void>)=>{
    const token=await digest(newSession());
    const login=await rpc('capital_bot_session',{verified_id:String(id),session_digest:token});
    if(login.error)return false;
    try{await run(token);}finally{await rpc('capital_end',{session_digest:token});}
    return true;
  };
  const get=async(token:string)=>{
    const remote=await rpc('capital_read',{session_digest:token});
    const before=remote.document?restoreSnapshot(JSON.stringify(remote.document)):undefined;
    return {remote,before};
  };
  const work=(data:FinancialSnapshot,now:Date)=>({...data,asOf:almatyDate(now)});
  return {
    async update(payload:unknown,now=new Date()) {
      const update=payload as Update|undefined;
      const msg=update?.message;
      const cb=update?.callback_query;
      const chat=msg?.chat??cb?.message?.chat;
      if(!chat||chat.type!=='private'||chat.id!==(msg?.from?.id??cb?.from.id)||!allowed.has(String(chat.id)))return;
      const id=chat.id;
      if(msg?.text&&/^\/start(?:\s|$)/u.test(msg.text)){await send(id,'Открой CAPITAL OS, чтобы проверить остаток и планы.',{reply_markup:open});return;}
      if(msg?.text&&!msg.text.startsWith('/')){
        const ok=await session(id,async token=>{
          const {before}=await get(token);
          if(!before){await send(id,'Сначала войди в облако и добавь счёт.',{reply_markup:open});return;}
          let operation:Operation|undefined;
          try{operation=parseBotInput(msg.text!,work(before,now));}catch{}
          if(!operation){await send(id,'Уточни запись: «Продукты 4090» или «Доход 200000 зарплата». Если счетов несколько, выбери счёт для бота в настройках.',{reply_markup:open});return;}
          const draft=await rpc('capital_bot_draft',{session_digest:token,action:'create',source_id:msg.message_id,draft_id:null,
            payload:{...operation,amount:operation.amount.toString()}});
          if(draft.state!=='pending')return;
          const parsed=draft.operation as {amount:string;kind:string;note:string;accountId:string;categoryId?:string};
          const account=before.ledger.accounts.find(a=>a.id===parsed.accountId)?.name??'Счёт';
          const category=before.ledger.categories.find(c=>c.id===parsed.categoryId)?.name;
          await send(id,(parsed.kind==='income'?'Доход ':'Расход ')+briefMoney(fromWire(parsed.amount))+' · '+parsed.note+
            '\nСчёт: '+account+(category?' · '+category:''),{reply_markup:{inline_keyboard:[[
              {text:'Подтвердить',callback_data:'accept:'+draft.id},{text:'Отменить',callback_data:'cancel:'+draft.id},
            ]]}});
        });
        if(!ok)await send(id,'Сначала войди в облако и добавь счёт.',{reply_markup:open});
      }
      const match=cb?.data?.match(/^(accept|cancel):([0-9a-f-]{36})$/u);
      if(!match||!cb)return;
      const respond=(text:string)=>telegram('answerCallbackQuery',{callback_query_id:cb.id,text,show_alert:false});
      const ok=await session(id,async token=>{
        const id=match[2]!;
        const draft=await rpc('capital_bot_draft',{session_digest:token,action:match[1]==='accept'?'approve':'cancel',source_id:null,draft_id:id,payload:null});
        if(draft.error){await respond('Черновик больше недоступен.');return;}
        if(draft.state==='cancelled'){await respond('Операция отменена');return;}
        if(match[1]==='cancel'){await respond('Черновик уже был подтверждён.');return;}
        const draftDigest=await digest('telegram-draft:'+id);
        const key={session_digest:token,request_id:id,request_digest:draftDigest};
        if((await rpc('capital_receipt',key)).revision!==undefined){await respond('Уже записано');return;}
        for(let attempt=0;attempt<3;attempt++){
          const {remote,before}=await get(token);
          if(!before)break;
          const raw=draft.operation as Omit<Operation,'amount'>&{amount:string};
          const operation={...raw,amount:fromWire(raw.amount)} as Operation;
          let next;
          try{next=execute(before.ledger,{action:'create',operation,id:'telegram:'+id,key:id,recordedAt:now.toISOString()}).ledger;}
          catch{
            if((await rpc('capital_receipt',key)).revision!==undefined){await respond('Уже записано');return;}
            break;
          }
          const document=validateTransition(JSON.parse(exportSnapshot({...work(before,now),ledger:next})),remote.document,'update');
          const saved=await rpc('capital_write',{...key,expected_revision:remote.revision,next_document:document,reset_history:false});
          if(saved.revision!==undefined){await respond('Операция записана');return;}
          if(saved.error!=='conflict')break;
        }
        await respond('Запись пока не создана. Проверь данные или повтори.');
      });
      if(!ok)await respond('Войди в CAPITAL OS.');
    },
    async tick(now=new Date()) {
      let users=0,sent=0;
      const time=stamp(now);
      for(const configured of allowed){
        const id=Number(configured);
        if(!Number.isSafeInteger(id))continue;
        await session(id,async token=>{
          const {before}=await get(token);
          if(!before?.automation?.notifications?.enabled)return;
          users++;
          const list=notificationCandidates(work(before,now),time);
          const items=list.length>8?[...list.slice(0,7),{key:'digest:'+time.day,text:'Есть другие напоминания. Открой календарь CAPITAL OS.'}]:list;
          for(const item of items){
            const base={session_digest:token,delivery_key:item.key};
            const claim=await rpc('capital_notification',{...base,next_state:'claim'});
            if(!claim.claimed)continue;
            let state:'sent'|'retry'|'unknown'|'failed';
            try{state=await send(id,item.text,{reply_markup:open});}catch{state='unknown';}
            await rpc('capital_notification',{...base,next_state:state});
            if(state==='sent')sent++;
          }
        });
      }
      return {users,sent};
    },
  };
}

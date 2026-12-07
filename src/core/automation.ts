import { accounting,active } from './accounting.js';
import { analytics } from './analytics.js';
import { budgetReports } from './budgets.js';
import { capital } from './capital.js';
import { addDays,daysBetween,period } from './dates.js';
import type { Period } from './dates.js';
import { eventStatus,occurrences } from './events.js';
import type { Recurrence } from './events.js';
import { fail,max,parseKzt } from './money.js';
import type { FinancialEvent,Operation } from './model.js';
import type { FinancialSnapshot } from './portability.js';
import { advice } from './intelligence.js';

export type RecurringEvent = Recurrence & { name:string; template:Omit<FinancialEvent,'id'|'date'|'settled'> };
export const notificationTypes=['morning','evening','bill','budget','gap','income','goal','weekly','monthly'] as const;
export type NotificationType=typeof notificationTypes[number];
export type NotificationSettings={enabled:boolean;includeAmounts:boolean;kinds:readonly NotificationType[];hour:number;minute:number;leadDays:number;eveningHour?:number;frequency?:'daily'|'weekdays'};
export const defaultNotifications:NotificationSettings={enabled:false,includeAmounts:false,kinds:notificationTypes,hour:8,minute:0,leadDays:2};
export function validateNotificationSettings(n:NotificationSettings) {
  if(n.frequency!==undefined&&!['daily','weekdays'].includes(n.frequency)) fail('Недопустимая частота уведомлений.');
  if(n.hour<0||n.hour>23||n.minute<0||n.minute>59||n.leadDays<0||n.leadDays>14||(n.eveningHour!==undefined&&(n.eveningHour<0||n.eveningHour>23))||
    new Set(n.kinds).size!==n.kinds.length||n.kinds.some(k=>!notificationTypes.includes(k))) fail('Недопустимые настройки уведомлений.');
}

export function withOccurrences(data:FinancialSnapshot,end:string,start=addDays(data.asOf,-31)) {
  const recorded=new Set(data.events.map(e=>e.id));
  const events=[...data.events];
  for(const rule of data.recurring??[]){
    for(const occurrence of occurrences(rule,{start,end:addDays(end,1)})){
      if(recorded.has(occurrence.key)) continue;
      events.push({...rule.template,id:occurrence.key,occurrenceKey:occurrence.key,date:occurrence.date,settled:0n,title:rule.name});
    }
  }
  return {...data,events};
}
export function reserveAfterPayment(data:FinancialSnapshot,event:FinancialEvent,paid:bigint) {
  let carry=paid;
  return data.reserves.flatMap(row=>{
    if(row.target!=='event'||row.targetId!==event.id||row.releasedOn) return [row];
    if(event.settled===event.amount) return [{...row,releasedOn:data.asOf}];
    if(carry===0n) return [row];
    const taken=carry<row.amount?carry:row.amount;
    carry-=taken;
    const closed={...row,releasedOn:data.asOf};
    return taken===row.amount?[closed]:[closed,{...row,id:row.id+':after:'+event.settled.toString(),amount:row.amount-taken,activatedOn:data.asOf}];
  });
}

export function report(data:FinancialSnapshot, range:Period) {
  period(range);
  const length=daysBetween(range.start,range.end);
  if(length>3660) fail('Максимальный период отчёта — 10 лет.');
  const end=addDays(range.end,-1);
  const after=accounting(data.ledger,end,data.reserves);
  const before=accounting(data.ledger,addDays(range.start,-1),data.reserves);
  const current=analytics(data.ledger,range);
  const previous=analytics(data.ledger,{start:addDays(range.start,-length),end:range.start});
  return {range,income:current.totalIncome,expenses:current.cashActual,net:current.totalIncome-current.cashActual,
    expenseChange:current.cashActual-previous.cashActual,incomeChange:current.totalIncome-previous.totalIncome,
    capitalChange:after.netWorth-before.netWorth,categories:current.byCategory,
    budgets:budgetReports(data.ledger,data.budgets,end,range),goals:capital(data.ledger,end,data).goals};
}

const aliases:Record<string,string>={продукты:'food',питание:'food',кофе:'food',еда:'food',такси:'transport',транспорт:'transport',проезд:'transport',
  аренда:'housing',коммуналка:'housing',здоровье:'health',аптека:'health',подписка:'subscriptions'};
export function suggestCategory(text:string,data:FinancialSnapshot) {
  const words:string[]=text.toLocaleLowerCase('ru').match(/[\p{L}\p{N}]+/gu)??[];
  const known=new Set(words.map(word=>aliases[word]).filter(Boolean));
  for(const cat of data.ledger.categories)
    if(cat.direction==='expense'&&!cat.archived&&words.includes(cat.name.toLocaleLowerCase('ru'))) known.add(cat.id);
  return known.size===1?data.ledger.categories.find(cat=>known.has(cat.id)&&!cat.archived)?.id:undefined;
}
export function parseBotInput(text:string,data:FinancialSnapshot):Operation | undefined {
  if(text.length>300) return undefined;
  const normalized=text.trim().replaceAll('\u00a0',' ');
  const income=/^доход\s+(\d+(?:[.,]\d{1,2})?)(?:\s+(.+))?$/iu.exec(normalized);
  const expense=/^([\p{L}][\p{L}\s-]{0,150})\s+(\d+(?:[.,]\d{1,2})?)$/u.exec(normalized);
  if(!income&&!expense) return undefined;
  const accounts=data.ledger.accounts.filter(a=>a.liquid&&!a.archived&&a.openedOn<=data.asOf);
  const account=accounts.length===1?accounts[0]:accounts.find(a=>a.id===data.automation?.botAccount);
  if(!account) return undefined;
  const amount=parseKzt(income?.[1]??expense![2]!);
  if(amount<=0n) return undefined;
  if(income) return {kind:'income',accountId:account.id,date:data.asOf,amount,incomeKind:/зарплат/iu.test(income[2]??'')?'earned':'other_external',note:income[2]??'Доход'};
  const note=expense![1]!.trim();
  const categoryId=suggestCategory(note,data);
  if(!categoryId) return undefined;
  return {kind:'expense',accountId:account.id,date:data.asOf,amount,categoryId,note};
}

const number=new Intl.NumberFormat('ru-KZ');
export function briefMoney(n:bigint){
  const amount=n<0n?-n:n;
  const fraction=amount%100n;
  return (n<0n?'−':'')+number.format(amount/100n)+(fraction?','+fraction.toString().padStart(2,'0'):'')+' ₸';
}
export function notificationCandidates(data:FinancialSnapshot,stamp:{hour:number;minute:number;weekday:number}) {
  const settings=data.automation?.notifications;
  if(!settings?.enabled)return [];
  const t=stamp.hour*60+stamp.minute;
  const due=settings.hour*60+settings.minute;
  const periodKey=data.asOf;
  const dailyAllowed=settings.frequency!=='weekdays'||(stamp.weekday>=1&&stamp.weekday<=5);
  const candidates:{key:string;text:string}[]=[];
  function add(kind:NotificationType,key:string,text:string,amount?:bigint) {
    if(settings?.kinds.includes(kind)) candidates.push({key:kind+':'+key,text:text+(settings.includeAmounts&&amount!==undefined?' '+briefMoney(amount)+'.':'')});
  }
  const dayReport=analytics(data.ledger,{start:data.asOf,end:addDays(data.asOf,1)});
  if(t>=due&&t<due+60){
    if(dailyAllowed)add('morning',periodKey,'Утренняя сводка CAPITAL OS. Открой приложение, чтобы проверить остаток и планы.',accounting(data.ledger,data.asOf,data.reserves).free);
    const calendar=withOccurrences(data,addDays(data.asOf,settings.leadDays));
    for(const event of calendar.events){
      if(!event.date||event.date<data.asOf||event.date>addDays(data.asOf,settings.leadDays)||event.state==='cancelled')continue;
      const remaining=eventStatus(event,data.asOf).remaining;
      if(event.kind==='reminder') add('bill',event.id+':'+event.date,'Запланировано финансовое напоминание. Подробности в CAPITAL OS.');
      if(remaining<=0n) continue;
      if(event.kind==='payment')add('bill',event.id+':'+event.date,'Предстоящий платёж '+event.date+'.',remaining);
      if(event.kind==='income')add('income',event.id+':'+event.date,'Ожидаемое поступление '+event.date+'.',remaining);
    }
    const findings=advice(calendar);
    for(const item of findings.filter(item=>item.id.startsWith('budget:')))
      add('budget',item.id+':'+data.asOf.slice(0,7)+'-'+String(Math.floor((Number(data.asOf.slice(8))-1)/7)),'Превышен один из бюджетов. Подробности в CAPITAL OS.',item.basis);
    const gap=findings.find(item=>item.id==='gap');
    if(gap)add('gap',periodKey,'Обязательные платежи могут превысить свободные средства.',gap.basis);
    for(const goal of capital(data.ledger,data.asOf,data).goals.filter(g=>g.reached))
      add('goal',goal.id,'Финансовая цель достигнута. Подробности в CAPITAL OS.',goal.backed);
    if(stamp.weekday===1){const totals=report(data,{start:addDays(data.asOf,-7),end:data.asOf});
      add('weekly',periodKey,'Еженедельный отчёт готов. Открой CAPITAL OS.',totals.net);}
    if(data.asOf.endsWith('-01')){const first=data.asOf.slice(0,7)+'-01';const start=addDays(addDays(first,-1),1-Number(addDays(first,-1).slice(8)));
      add('monthly',data.asOf.slice(0,7),'Ежемесячный отчёт готов. Открой CAPITAL OS.',report(data,{start,end:first}).net);}
  }
  if(dailyAllowed&&t>=((settings.eveningHour??20)*60)&&t<((settings.eveningHour??20)*60+60)&&dayReport.gross===0n)
    add('evening',periodKey,'Если сегодня были расходы, внеси их в CAPITAL OS.');
  return candidates;
}

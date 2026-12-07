import {expect,it,vi} from 'vitest';
import {briefMoney,dailyLimit,defaultNotifications,notificationCandidates,report,reserveAfterPayment,withOccurrences} from '../src/index.js';
import {accountCsv,bankTable,kaspiRows,mapBankRows} from '../src/core/bank.js';
import {exportSnapshot,parseBotInput} from '../src/index.js';
import {botAutomation} from '../src/cloud/bot.js';
import {jan,k,snapshot} from './fixtures.js';
import type {FinancialSnapshot} from '../src/index.js';

it('expands daily and monthly events exactly once, including month ends, without posting cash',()=>{
  const data:FinancialSnapshot={...snapshot(),recurring:[
    {id:'rent',name:'Аренда',anchor:'2026-01-31',interval:1,cadence:'month',
      template:{kind:'payment',required:true,state:'planned',amount:k(5000),categoryId:'rent'}},
    {id:'remind',name:'Учет',anchor:jan,interval:3,cadence:'day',end:'2026-01-10',template:{kind:'reminder',amount:0n,state:'planned'}},
  ]};
  const view=withOccurrences(data,'2026-03-31');
  expect(view.events.filter(e=>e.id.startsWith('rent:')).map(e=>e.date)).toEqual(['2026-01-31','2026-02-28','2026-03-31']);
  expect(view.events.filter(e=>e.kind==='reminder')).toHaveLength(4);
  expect(withOccurrences(view,'2026-03-31').events).toHaveLength(view.events.length);
  expect(view.ledger).toBe(data.ledger);
  expect(dailyLimit(data).obligations).toBe(0n);
});
it('releases the covered part of a reserve on partial settlement',()=>{
  const data:FinancialSnapshot={...snapshot(),reserves:[{id:'r',accountId:'bank',amount:k(4000),activatedOn:jan,target:'event',targetId:'rent'}]};
  const event={id:'rent',kind:'payment' as const,state:'confirmed' as const,date:jan,amount:k(4000),settled:k(1000)};
  const result=reserveAfterPayment(data,event,k(1000));
  expect(result[0]?.releasedOn).toBe(jan);
  expect(result[1]?.amount).toBe(k(3000));
});
it('requires explicit notification opt-in and hides amounts by default',()=>{
  const data=snapshot();
  expect(notificationCandidates(data,{hour:8,minute:0,weekday:4})).toEqual([]);
  const enabled={...data,automation:{notifications:{...defaultNotifications,enabled:true}}};
  expect(notificationCandidates(enabled,{hour:9,minute:1,weekday:4})).toEqual([]);
  expect(notificationCandidates(enabled,{hour:8,minute:14,weekday:4})[0]?.text).not.toMatch(/₸/u);
  expect(notificationCandidates({...enabled,automation:{notifications:{...enabled.automation.notifications,includeAmounts:true}}},{hour:8,minute:14,weekday:4})[0]?.text).toMatch(/₸/u);
});
it('maps semicolon CSV and fails closed for signed PDF rows without a recognized currency',()=>{
  const table=bankTable('Дата;Сумма;Описание\n01.01.2026;-12,90;Кофе\n02.01.2026;120;Неясно');
  const rows=mapBankRows(table.rows,{day:0,amount:1,description:2});
  expect(rows.map(r=>r.direction)).toEqual(['expense','']);
  expect(accountCsv(rows,'bank')).toContain('"2026-01-01","expense","12,90"');
  expect(kaspiRows(['01.01.2026 +100,23 ₸ Пополнение'])[0]?.direction).toBe('income');
  expect(()=>kaspiRows(['01.01.2026 -100 Данные неполные'])).toThrow(/CSV/);
  expect(report(snapshot(),{start:jan,end:'2026-01-02'}).capitalChange).toBe(k(20000));
});
it('requires the owner to confirm a recognized bot draft before a ledger write',async()=>{
  const data={...snapshot(),automation:{botAccount:'bank'}};
  const document=JSON.parse(exportSnapshot(data));
  const id='9fd4a573-419a-46f6-b354-0bead32c2d8d';
  const draft={kind:'expense',accountId:'bank',date:jan,amount:'409000',categoryId:'food',note:'Продукты'};
  expect(parseBotInput('Продукты 4090',data)).toMatchObject({amount:k(4090),categoryId:'food'});
  expect(parseBotInput('Неясно 123',data)).toBeUndefined();
  expect(briefMoney(1290n)).toBe('12,90 ₸');
  const rpc=vi.fn(async(name:string,_args:unknown):Promise<Record<string,unknown>>=>{
    if(name==='capital_read')return {revision:0,document};
    if(name==='capital_bot_draft')return{id,state:'pending',operation:draft};
    if(name==='capital_receipt')return {miss:true};
    if(name==='capital_write')return {revision:1};
    return {};
  });
  const sender=vi.fn(async()=> 'sent' as const);
  const bot=botAutomation(rpc,sender,new Set(['100']),'https://example.test');
  await bot.update({message:{message_id:1,text:'Продукты 4090',from:{id:101},chat:{id:101,type:'private'}}},new Date(jan));
  expect(rpc).not.toHaveBeenCalled();
  await bot.update({message:{message_id:1,text:'Продукты 4090',from:{id:100},chat:{id:100,type:'private'}}},new Date(jan));
  expect(rpc.mock.calls.some(([name])=>name==='capital_write')).toBe(false);
  expect(JSON.stringify(sender.mock.calls)).toContain('Подтвердить');
  await bot.update({callback_query:{id:'callback',data:'accept:'+id,from:{id:100},message:{chat:{id:100,type:'private'}}}},new Date(jan));
  expect(rpc.mock.calls.filter(([name])=>name==='capital_write')).toHaveLength(1);
});

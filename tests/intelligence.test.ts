import {expect,it} from 'vitest';
import {allocateIncome,cushion,dailyLimit,defaultPreferences,exportSnapshot,health,incomeProposal,modelCapital,restoreSnapshot} from '../src/index.js';
import {jan,k,opening,post,snapshot} from './fixtures.js';
import type {FinancialSnapshot} from '../src/index.js';

function example():FinancialSnapshot {
  return {...snapshot(post(opening(),'income',{kind:'income',accountId:'bank',incomeKind:'gift',amount:k(10000),date:jan})),
    preferences:{...defaultPreferences,essentialMonthly:k(3000),horizonDays:10},
    events:[{id:'r',kind:'payment',amount:k(4000),date:'2026-01-05',state:'planned',required:true,settled:0n,categoryId:'rent'}]};
}
it('protects obligations and avoids using unconfirmed receipts to increase the limit',()=>{
  const data=example();
  const added={...data,events:[...data.events,{id:'paid-later',kind:'income' as const,amount:k(30_000),date:'2026-01-02',state:'planned' as const,incomeKind:'earned' as const,settled:0n}]};
  expect(dailyLimit(added)).toEqual(dailyLimit(data));
  expect(dailyLimit(data)).toMatchObject({limit:k(2600),obligations:k(4000),days:10});
  expect(dailyLimit({...data,ledger:opening(-2000)}).limit).toBe(0n);
});
it('creates reserves once per income, before or after portability roundtrip',()=>{
  const data=example();
  expect(incomeProposal(data,'income')?.targets[0]?.amount).toBe(k(4000));
  const amounts=new Map([['r',k(3000)]]);
  const after=allocateIncome(data,'income',amounts);
  expect(after.reserves).toHaveLength(1);
  expect(allocateIncome(after,'income',amounts)).toBe(after);
  expect(incomeProposal(restoreSnapshot(exportSnapshot(after)),'income')).toBeUndefined();
  expect(dailyLimit(after).limit).toBe(dailyLimit(data).limit);
  expect(()=>allocateIncome(data,'income',new Map([['r',k(6000)]]))).toThrow();
});
it('keeps scenarios read-only and does not invent a complete score or reserve target',()=>{
  const data=snapshot();
  expect(health(data).score).toBeUndefined();
  expect(cushion(data).target).toBeUndefined();
  const input={months:1,monthlyIncome:k(1000),monthlyExpense:k(500),monthlySaving:k(100),shock:k(200),scenario:'purchase' as const};
  expect(modelCapital(data,input).rows[0]).toMatchObject({capital:k(20300),balance:k(20200)});
  expect(data.ledger.transactions).toHaveLength(1);
});

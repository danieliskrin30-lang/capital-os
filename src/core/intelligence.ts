import { withOccurrences } from './automation.js';
import { accounting, active, checkNewReserve } from './accounting.js';
import { analytics } from './analytics.js';
import { budgetReports } from './budgets.js';
import { capital } from './capital.js';
import { addDays, daysBetween, monthlyDate } from './dates.js';
import { eventStatus } from './events.js';
import { fail, max, min, storedMoney, sum } from './money.js';
import type { FinancialEvent, Reserve } from './model.js';
import type { FinancialSnapshot } from './portability.js';

export interface Preferences {
  horizonDays: number;
  essentialMonthly?: bigint;
  cushionMonths: number;
  cushionTarget?: bigint;
  monthlySaving?: bigint;
  priority: 'cushion'|'goals';
}
export const defaultPreferences: Preferences = {horizonDays:30,cushionMonths:3,priority:'cushion'};
export function validatePreferences(p: Preferences) {
  if (!Number.isInteger(p.horizonDays) || p.horizonDays < 1 || p.horizonDays > 365 ||
    ![1,3,6,12].includes(p.cushionMonths) || !['cushion','goals'].includes(p.priority))
    fail('Проверьте параметры финансовой стратегии.');
  for (const amount of [p.essentialMonthly,p.cushionTarget,p.monthlySaving])
    if (amount !== undefined && storedMoney(amount) < 0n) fail('Суммы в настройках должны быть неотрицательными.');
}
const monthStart = (day: string) => day.slice(0,7)+'-01';
const ceil = (amount: bigint, count: bigint) => (amount + count - 1n) / count;
const settings = (data: FinancialSnapshot) => data.preferences ?? defaultPreferences;

export function cushion(data: FinancialSnapshot) {
  const p = settings(data);
  const current = capital(data.ledger,data.asOf,data);
  const start = monthlyDate(monthStart(data.asOf),-1);
  const end = monthStart(data.asOf);
  const coverage = data.historyCoverage;
  const essentialRows = active(data.ledger,data.asOf).filter(row=>row.operation.kind==='expense' && row.operation.essential &&
    row.operation.date>=start && row.operation.date<end);
  const wholeMonth = essentialRows.length>0 && essentialRows.every(({operation}) => operation.kind==='expense' &&
    coverage.some(item=>item.categoryId===operation.categoryId && item.period.start<=start && item.period.end>=end));
  const cost = p.essentialMonthly ?? (wholeMonth ? analytics(data.ledger,{start,end}).essential : undefined);
  const target = p.cushionTarget ?? (cost===undefined ? undefined : cost*BigInt(p.cushionMonths));
  const remaining = target===undefined ? undefined : max(0n,target-current.emergency);
  return {cost,source:p.essentialMonthly===undefined?'history':'settings',saved:current.emergency,target,remaining,
    levels:[1,3,6,12].map(months=>({months,amount:cost===undefined?undefined:cost*BigInt(months)})),
    autonomy:cost && cost>0n ? current.emergency*30n/cost : undefined,
    monthsToTarget:remaining===0n?0n:remaining!==undefined && p.monthlySaving && p.monthlySaving>0n?ceil(remaining,p.monthlySaving):undefined};
}
function openPayments(data: FinancialSnapshot,end: string) {
  return data.events.filter(event=>event.kind==='payment' && event.date && event.date<=end &&
    event.state!=='cancelled' && eventStatus(event,data.asOf).remaining>0n).sort((a,b)=>a.date!.localeCompare(b.date!));
}
function backedFor(data: FinancialSnapshot, targetId: string, coverage = accounting(data.ledger,data.asOf,data.reserves).coverage) {
  return sum(coverage.filter(r=>r.target==='event'&&r.targetId===targetId).map(r=>r.backed));
}
export function dailyLimit(data: FinancialSnapshot) {
  const p=settings(data);
  data=withOccurrences(data,addDays(data.asOf,p.horizonDays));
  const liquid=accounting(data.ledger,data.asOf,data.reserves);
  const next=data.events.filter(e=>e.kind==='income'&&e.state==='confirmed'&&e.date&&e.date>data.asOf&&e.amount>e.settled)
    .map(e=>e.date!).sort()[0];
  const days=next?Math.min(p.horizonDays,daysBetween(data.asOf,next)):p.horizonDays;
  const end=addDays(data.asOf,days-1);
  const required=openPayments(data,end).filter(e=>e.required);
  const obligations=sum(required.map(e=>max(0n,e.amount-e.settled-backedFor(data,e.id,liquid.coverage))));
  const assumptions=cushion(data);
  const dailyEssential=assumptions.cost===undefined?undefined:ceil(assumptions.cost,30n);
  const datedEssential=sum(required.filter(e=>e.date!>=data.asOf).map(e=>e.amount-e.settled));
  const essentialReserve=dailyEssential===undefined?undefined:max(0n,dailyEssential*BigInt(days)-datedEssential);
  const goalReserve=sum(data.contributions.filter(c=>c.state==='planned'&&c.date>=data.asOf&&c.date<=end).map(c=>c.amount));
  const distributable=max(0n,liquid.free-obligations-(essentialReserve??0n)-goalReserve);
  return {limit:distributable/BigInt(days),days,next:next&&days===daysBetween(data.asOf,next)?next:undefined,
    free:liquid.free,obligations,essentialReserve,goalReserve,partial:dailyEssential===undefined};
}

export type Proposal = {target:'event'|'fund';targetId:string;name:string;amount:bigint};
export function incomeProposal(data: FinancialSnapshot,id: string) {
  if (data.allocationReceipts?.some(r=>r.transactionId===id)) return undefined;
  const found=active(data.ledger,data.asOf).find(row=>row.id===id)?.operation;
  if (found?.kind!=='income') return undefined;
  const acc=data.ledger.accounts.find(a=>a.id===found.accountId&&a.liquid&&!a.archived);
  if (!acc) return undefined;
  const c=capital(data.ledger,data.asOf,data);
  const accountFree=max(0n,(c.snapshot.accounts.get(acc.id)??0n)-sum(c.snapshot.coverage.filter(r=>r.accountId===acc.id).map(r=>r.amount)));
  const spendable=min(found.amount,accountFree);
  let remaining=spendable;
  const targets: Proposal[]=[];
  const fill=(proposal:Proposal)=>{
    if (proposal.amount<=0n) return;
    const amount=min(proposal.amount,remaining);
    targets.push({...proposal,amount});remaining-=amount;
  };
  const p=settings(data);
  const limit=dailyLimit(data);
  const horizon=addDays(data.asOf,limit.days-1);
  const events=openPayments(withOccurrences(data,horizon),horizon).filter(e=>!e.accountId||e.accountId===acc.id);
  const payment=(e:FinancialEvent)=>fill({target:'event',targetId:e.id,
    name:data.ledger.categories.find(v=>v.id===e.categoryId)?.name??'Платёж',amount:max(0n,e.amount-e.settled-backedFor(data,e.id,c.snapshot.coverage))});
  events.filter(e=>e.required).forEach(payment);
  const living=min(remaining,limit.essentialReserve??0n);
  remaining-=living;
  events.filter(e=>!e.required).forEach(payment);
  const protect=()=>{
    const fund=c.funds.find(f=>f.kind==='emergency');
    if (fund) fill({target:'fund',targetId:fund.id,name:fund.name,amount:cushion(data).remaining??0n});
  };
  const goals=()=>[...c.goals].sort((a,b)=>(a.targetDate??'9999').localeCompare(b.targetDate??'9999')).forEach(g=>{
    const fund=c.funds.find(f=>f.id===g.fundId)!;
    if (fund.kind!=='emergency') fill({target:'fund',targetId:fund.id,name:fund.name,
      amount:min(g.left,found.incomeKind==='earned'?g.requiredInstallment??g.left:g.left)});
  });
  if (p.priority==='goals') { goals();protect(); } else { protect();goals(); }
  const savings=c.funds.find(f=>f.kind==='custom'&&!c.goals.some(g=>g.fundId===f.id));
  if (savings && p.monthlySaving) fill({target:'fund',targetId:savings.id,name:savings.name,amount:p.monthlySaving});
  return {receipt:found,accountId:acc.id,spendable,targets,living,free:remaining};
}
export function allocateIncome(data: FinancialSnapshot,id: string, amounts:ReadonlyMap<string,bigint>) {
  if(data.allocationReceipts?.some(r=>r.transactionId===id)) return data;
  const p=incomeProposal(data,id);
  if(!p) fail('Поступление недоступно.');
  const requested=sum(amounts.values());
  if(requested>p.spendable || [...amounts.values()].some(x=>x<0n)) fail('Сумма резервов превышает доступное поступление.');
  const reserves=[...data.reserves];
  for(const [targetId,amount] of amounts){
    const destination=p.targets.find(t=>t.targetId===targetId);
    if(!destination) fail('Получатель резерва недоступен.');
    if(amount===0n) continue;
    if(destination.target==='event'){
      const scope=withOccurrences(data,addDays(data.asOf,settings(data).horizonDays));
      const event=scope.events.find(e=>e.id===targetId)!;
      if(amount>event.amount-event.settled-backedFor(data,targetId)) fail('Резерв превышает остаток платежа.');
    }
    const item:Reserve={id:'allocate:'+id+':'+targetId,accountId:p.accountId,target:destination.target,targetId,amount,activatedOn:data.asOf};
    checkNewReserve(data.ledger,data.asOf,reserves,item);reserves.push(item);
  }
  const records=withOccurrences(data,addDays(data.asOf,settings(data).horizonDays)).events
    .filter(event=>reserves.some(row=>row.target==='event'&&row.targetId===event.id));
  const events=[...data.events,...records.filter(event=>!data.events.some(stored=>stored.id===event.id))];
  return {...data,events,reserves,allocationReceipts:[...(data.allocationReceipts??[]),{transactionId:id}]};
}

export const horizonsMonths=[1,3,6,12,36,60,120] as const;
export type ScenarioKind='base'|'conservative'|'optimistic'|'salary_delay'|'income_loss'|'expense_rise'|'purchase'|'extra_income'|'unexpected'|'saving';
export function modelCapital(data:FinancialSnapshot, input:{monthlyIncome:bigint;monthlyExpense:bigint;monthlySaving:bigint;shock:bigint;months:number;scenario:ScenarioKind}) {
  for(const v of [input.monthlyIncome,input.monthlyExpense,input.monthlySaving,input.shock]) if(v<0n) fail('Введите неотрицательные суммы.');
  if(!horizonsMonths.some(x=>x===input.months)) fail('Недоступный горизонт.');
  const c=capital(data.ledger,data.asOf,data);
  let balance=c.snapshot.free, equity=c.snapshot.netWorth, earmarked=0n, heldSalary=0n;
  const rows=[];
  let low=balance;
  const outstanding=sum(c.snapshot.liabilities.values());
  data=withOccurrences(data,monthlyDate(data.asOf,input.months));
  const payments=openPayments(data,monthlyDate(data.asOf,input.months));
  const datedIncome=data.events.filter(e=>e.kind==='income'&&e.state!=='cancelled'&&e.date&&e.date>=data.asOf&&e.amount>e.settled);
  for(let i=1;i<=input.months;i++){
    const start=monthlyDate(data.asOf,i-1), end=monthlyDate(data.asOf,i);
    const slice=(e:FinancialEvent)=>e.date!<=end&&(i===1||e.date!>start);
    const obligations=payments.filter(slice);
    const known=sum(obligations.map(e=>e.amount-e.settled));
    const reserved=sum(obligations.map(e=>min(e.amount-e.settled,backedFor(data,e.id,c.snapshot.coverage))));
    let scheduled=sum(datedIncome.filter(e=>slice(e)&&(input.scenario!=='conservative'||e.state==='confirmed')).map(e=>e.amount-e.settled));
    if(input.scenario==='salary_delay'){
      const salary=sum(datedIncome.filter(e=>slice(e)&&e.salary).map(e=>e.amount-e.settled));
      scheduled+=heldSalary-salary;heldSalary=salary;
    }
    let income=input.monthlyIncome+scheduled;
    let expense=input.monthlyExpense+known;
    if(input.scenario==='conservative'){income=input.monthlyIncome*9n/10n+scheduled;expense=input.monthlyExpense*11n/10n+known;}
    if(input.scenario==='optimistic'){income=input.monthlyIncome*11n/10n+scheduled;expense=input.monthlyExpense*95n/100n+known;}
    if(input.scenario==='income_loss') income=max(0n,income-(input.shock||input.monthlyIncome));
    if(input.scenario==='expense_rise') expense+=input.shock;
    if(i===1 && (input.scenario==='purchase'||input.scenario==='unexpected')) expense+=input.shock;
    if(i===1 && input.scenario==='extra_income') income+=input.shock;
    const contribution=sum(data.contributions.filter(e=>e.state==='planned'&&e.date<=end&&e.date>start).map(e=>e.amount));
    const requested=contribution+(input.scenario==='saving'?input.shock:input.monthlySaving);
    balance+=income-expense+reserved; equity+=income-expense;
    low=min(low,balance);
    const savings=min(max(0n,balance),requested);
    balance-=savings;earmarked+=savings;
    rows.push({day:end,balance,capital:equity,committed:earmarked,scheduledPayments:known,scheduledIncome:scheduled});
  }
  const plannedGoals=c.goals.map(g=>{
    const totalGoals=sum(c.goals.map(item=>item.left));
    const atClose=totalGoals>0n?earmarked*g.left/totalGoals:0n;
    const used=min(g.left,atClose);
    return {id:g.id,backed:g.backed,projected:g.backed+used,target:g.target,reached:used===g.left};
  });
  return {actual:c.snapshot.netWorth,actualReserve:c.snapshot.reserved,liabilities:outstanding,rows,low,goals:plannedGoals};
}

export function health(data:FinancialSnapshot) {
  const start=monthlyDate(monthStart(data.asOf),-1),end=monthStart(data.asOf);
  const report=analytics(data.ledger,{start,end});
  const before=analytics(data.ledger,{start:monthlyDate(start,-1),end:start});
  const c=cushion(data), ledger=accounting(data.ledger,data.asOf,data.reserves), p=settings(data);
  const budgets=budgetReports(data.ledger,data.budgets,data.asOf,{start,end}).filter(r=>r.closed);
  const scored=(label:string,weight:number,num?:bigint,den?:bigint)=>({label,weight,num,den,
    value:num!==undefined&&den!==undefined&&den>0n?Number(min(100n,max(0n,num*100n/den))):undefined});
  const income=report.totalIncome>0n?report.totalIncome:undefined;
  const rows=[
    scored('Денежный поток',20,income===undefined?undefined:income-report.cashActual,income===undefined?undefined:max(1n,income/5n)),
    scored('Накопления',10,p.monthlySaving&&income!==undefined?max(0n,income-report.cashActual):undefined,p.monthlySaving),
    scored('Подушка',20,c.saved,c.target),
    scored('Задолженность',15,income===undefined?undefined:max(0n,6n*income-sum(ledger.liabilities.values())),income===undefined?undefined:6n*income),
    scored('Стабильность дохода',10,income&&before.totalIncome>0n?min(before.totalIncome,income):undefined,income?max(before.totalIncome,income):undefined),
    scored('Бюджеты',15,budgets.length?BigInt(budgets.filter(b=>!b.exceeded).length):undefined,BigInt(budgets.length)),
    scored('Ликвидность',10,ledger.free,c.cost),
  ];
  const known=rows.filter(row=>row.value!==undefined);
  const weight=known.reduce((a,b)=>a+b.weight,0);
  return {rows,weight,score:weight===100?Math.round(known.reduce((a,b)=>a+b.value!*b.weight,0)/100):undefined};
}

export function advice(data:FinancialSnapshot) {
  const results:{id:string;what:string;why:string;basis:bigint;action:string;effect:string}[]=[];
  const c=cushion(data), limit=dailyLimit(data);
  const start=monthStart(data.asOf), end=monthlyDate(start,1);
  const budgets=budgetReports(data.ledger,data.budgets,data.asOf,{start,end});
  for(const row of budgets.filter(x=>x.exceeded&&x.hardWarning))results.push({id:'budget:'+row.budget.id,what:'Превышен бюджет '+(data.ledger.categories.find(c=>c.id===row.budget.categoryId)?.name??'всех расходов'),why:'Лимит периода уже исчерпан.',basis:-row.remaining,action:'Проверь оставшиеся необязательные траты.',effect:'Пауза снизит дальнейшее превышение.'});
  if(limit.free<limit.obligations) results.push({id:'gap',what:'Возможен кассовый разрыв',why:'Обязательные платежи превышают доступные средства.',basis:limit.obligations-limit.free,action:'Сверь даты платежей и доступные резервы.',effect:'Проверка покажет, какую сумму нужно покрыть до срока.'});
  if(c.remaining!==undefined&&c.remaining>0n) results.push({id:'cushion',what:'До цели подушки не хватает средств',why:'Резерв покрывает меньше выбранного срока.',basis:c.remaining,action:'Распредели часть следующего поступления в резерв.',effect:'Свободный остаток уменьшится, обеспеченный резерв вырастет.'});
  const goals=capital(data.ledger,data.asOf,data).goals;
  for(const g of goals.filter(x=>x.left>0n&&x.targetDate&&(!x.projectedDate||x.projectedDate>x.targetDate!))) results.push({id:'goal:'+g.id,what:'Проверь срок цели «'+(data.funds.find(f=>f.id===g.fundId)?.name??'Без названия')+'»',why:'Подтверждённого графика до выбранной даты недостаточно.',basis:g.left,action:'Уточни срок или сумму пополнений.',effect:'Новый график покажет достижимую дату.'});
  const last=monthlyDate(start,-1), prior=monthlyDate(start,-2);
  const latest=analytics(data.ledger,{start:last,end:start}), previous=analytics(data.ledger,{start:prior,end:last});
  if(latest.totalIncome>0n&&previous.totalIncome>0n&&previous.cashActual>0n&&latest.cashActual*previous.totalIncome>previous.cashActual*latest.totalIncome)
    results.push({id:'growth',what:'Расходы растут быстрее доходов',why:'Доля расходов в доходе выше предыдущего полного месяца.',basis:latest.cashActual-previous.cashActual,action:'Посмотри структуру расходов за оба месяца.',effect:'Это поможет отделить разовый расход от регулярного.'});
  if(latest.gross>0n&&latest.optional*2n>latest.gross)
    results.push({id:'optional',what:'Необязательные расходы выше половины известных трат',why:'Они влияют на остаток для целей.',basis:latest.optional,action:'Выбери одну категорию расходов для сокращения.',effect:'Сэкономленные средства можно направить на цель.'});
  const available=max(0n,limit.free-limit.obligations-(limit.essentialReserve??0n)-limit.goalReserve);
  if(available>0n&&!limit.partial) results.push({id:'available',what:'Есть остаток для распределения',why:'Минимум и текущие обязательства учтены.',basis:available,action:'Выбери цель для части остатка.',effect:'Резерв увеличится без изменения общего остатка.'});
  return results;
}

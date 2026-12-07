import { useState } from 'react';
import { Gauge, Lightbulb, Shield, TrendingUp, Wallet } from 'lucide-react';
import { active, advice, allocateIncome, cushion, dailyLimit, defaultPreferences, health, horizonsMonths, incomeProposal, modelCapital, parseKzt } from '../index.js';
import type { ScenarioKind } from '../index.js';
import {money,raw,shortDate} from '../local/data.js';
import { Field,Form,LinkButton,Meter,Row,Section,Title,option,value } from './kit.js';
import type { Context } from './kit.js';
import { BalanceChart } from './visuals.js';

const scenarios:Record<ScenarioKind,string>={base:'Базовый',conservative:'Консервативный',optimistic:'Оптимистичный',salary_delay:'Задержка зарплаты',
  income_loss:'Потеря дохода',expense_rise:'Рост расходов',purchase:'Крупная покупка',extra_income:'Дополнительный доход',unexpected:'Непредвиденный расход',saving:'Изменение накоплений'};
export function strategySettings(ctx:Context) {
  const p=ctx.data.preferences??defaultPreferences;
  ctx.show(<Form title="Правила стратегии" onSubmit={async form=>{
    const amount=(name:string)=>value(form,name)?parseKzt(value(form,name)):undefined;
    await ctx.mutate(data=>({...data,preferences:{horizonDays:Number(value(form,'days')),essentialMonthly:amount('essential'),
      cushionMonths:Number(value(form,'months')),cushionTarget:amount('target'),monthlySaving:amount('saving'),
      priority:value(form,'priority')==='goals'?'goals':'cushion'}}));
    ctx.close();
  }}>
    <Field title="Горизонт без даты дохода · дней"><input name="days" type="number" min={1} max={365} required defaultValue={p.horizonDays}/></Field>
    <Field title="Минимальные расходы в месяц, ₸"><input name="essential" inputMode="decimal" defaultValue={p.essentialMonthly===undefined?'':raw(p.essentialMonthly)}/></Field>
    <Field title="Цель подушки · месяцев"><select name="months" defaultValue={p.cushionMonths}>{[1,3,6,12].map(m=>option(String(m),String(m)))}</select></Field>
    <Field title="Своя цель подушки, ₸"><input name="target" inputMode="decimal" defaultValue={p.cushionTarget===undefined?'':raw(p.cushionTarget)}/></Field>
    <Field title="План накоплений в месяц, ₸"><input name="saving" inputMode="decimal" defaultValue={p.monthlySaving===undefined?'':raw(p.monthlySaving)}/></Field>
    <Field title="Приоритет после текущих расходов"><select name="priority" defaultValue={p.priority}>{option('cushion','Финансовая подушка')}{option('goals','Цели')}</select></Field>
  </Form>);
}
export function AllocationPrompt({ctx}:{ctx:Context}) {
  const rows=active(ctx.data.ledger,ctx.data.asOf);
  const latest=[...rows].reverse().find(row=>row.operation.kind==='income'&&row.operation.date===ctx.data.asOf);
  if(!latest) return null;
  const plan=incomeProposal(ctx.data,latest.id);
  if(!plan) return null;
  const show=()=>ctx.show(<Form title="Распределить поступление" submit="Подтвердить резервы" text="Суммы можно изменить. Деньги на повседневные расходы и свободный остаток остаются на счёте."
    onSubmit={async form=>{
      const amounts=new Map(plan.targets.map(target=>[target.targetId,parseKzt(value(form,'reserve:'+target.targetId)||'0')]));
      await ctx.mutate(data=>allocateIncome(data,latest.id,amounts));ctx.close();ctx.notify('Распределение подтверждено');
    }}>
    <p>Доступно из поступления <strong>{money(plan.spendable)}</strong></p>
    {plan.targets.map(target=><Field key={target.targetId} title={target.name}><input name={'reserve:'+target.targetId} inputMode="decimal" defaultValue={raw(target.amount)}/></Field>)}
    <p>На ежедневные расходы {money(plan.living)} · Свободно по предложению {money(plan.free)}</p>
  </Form>);
  return <Section><Row icon={Wallet} title="Распределить новое поступление" detail="Проверь предложение перед созданием резервов" right={money(plan.receipt.amount)} onClick={show}/></Section>;
}
export function Strategy({ctx}:{ctx:Context}) {
  const [simulation,setSimulation]=useState<ReturnType<typeof modelCapital>>();
  const limit=dailyLimit(ctx.data);
  const reserve=cushion(ctx.data);
  const score=health(ctx.data);
  const adviceRows=advice(ctx.data);
  const last=simulation?.rows.at(-1);
  const [scenario,selectScenario]=useState<ScenarioKind>('base');
  return <>
    <Title label="Финансовая стратегия" detail="Лимиты, резервы и последствия решений" action={<button className="button secondary" onClick={()=>strategySettings(ctx)}>Параметры</button>}/>
    <div className="subnav"><button onClick={()=>ctx.go('capital')}>Капитал</button><button aria-current="page">Стратегия</button><button onClick={()=>ctx.go('forecast')}>Прогноз</button></div>
    <div className="content-grid">
      <Section title="Безопасный дневной лимит"><span className="section-amount">{money(limit.limit)}</span>
        <p className="muted">{limit.next?'До подтверждённого поступления '+shortDate(limit.next):'Горизонт '+limit.days+' дн., без учёта будущих доходов'}</p>
        <Row icon={Wallet} title="Свободные средства" right={money(limit.free)}/>
        <Row icon={Gauge} title="Обязательства без покрытия" right={money(limit.obligations)}/>
        <p>На цели {money(limit.goalReserve)} · На минимальные расходы {limit.essentialReserve===undefined?'нет данных':money(limit.essentialReserve)}</p>
        {limit.partial&&<p className="alert">Это верхняя оценка. Укажи минимальные расходы, чтобы уточнить лимит.</p>}
      </Section>
      <Section title="Финансовая подушка"><span className="section-amount">{money(reserve.saved)}</span>
        <p>{reserve.target===undefined?'Укажи минимальные расходы или свою цель.':'Цель '+money(reserve.target)+' · Не хватает '+money(reserve.remaining!)}</p>
        {reserve.cost!==undefined&&<p>Минимум в месяц {money(reserve.cost)} · {reserve.source==='settings'?'указан в параметрах':'последний полный месяц'}</p>}
        {reserve.autonomy!==undefined&&<p>Автономность {String(reserve.autonomy)} дн.</p>}
        {reserve.monthsToTarget!==undefined&&<p>{reserve.monthsToTarget===0n?'Цель уже достигнута':'До цели около '+String(reserve.monthsToTarget)+' мес.'}</p>}
        {reserve.levels.filter(r=>r.amount!==undefined).map(r=><Row key={r.months} icon={Shield} title={r.months+' мес.'} right={money(r.amount!)}/>)}
      </Section>
      <Section title="Индекс финансового здоровья">
        <strong className="section-amount">{score.score===undefined?'Неполная оценка':score.score+' / 100'}</strong>
        <p className="muted">Доступно {score.weight}% веса. Компоненты объясняют результат. Это ориентир приложения, не банковский рейтинг.</p>
        {score.rows.map(row=><div className="inset" key={row.label}><strong>{row.label} · вес {row.weight}%</strong>
          <span>{row.value===undefined?'Нет данных':row.value+' / 100'}</span>{row.value!==undefined&&<Meter value={row.value} label={row.label}/>}</div>)}
      </Section>
      <Section title="Финансовый советник">
        {adviceRows.length?adviceRows.map(item=><div className="inset" key={item.id}><strong>{item.what}</strong><p>{item.why}</p>
          <p className="muted">Основание · {money(item.basis)}</p><p>{item.action} {item.effect}</p></div>):<Row icon={Lightbulb} title="Пока нет рекомендаций" detail="Записи, планы и бюджеты дают данные для проверки правил."/>}
      </Section>
      <Section className="full-span" title="Модель капитала">
        <Form title="Параметры сценария" submit="Рассчитать" onSubmit={form=>{
          const read=(name:string)=>parseKzt(value(form,name)||'0');
          setSimulation(modelCapital(ctx.data,{monthlyIncome:read('income'),monthlyExpense:read('expense'),monthlySaving:read('saving'),
            shock:read('shock'),months:Number(value(form,'months')),scenario}));
        }}>
          <p className="muted">Укажи суммы сверх событий календаря, чтобы не считать их дважды. Модель без инвестиционной доходности.</p>
          <div className="form-grid">
            <Field title="Месячный доход, ₸"><input inputMode="decimal" name="income" placeholder="0"/></Field>
            <Field title="Месячные расходы, ₸"><input inputMode="decimal" name="expense" placeholder="0"/></Field>
            <Field title="Месячные накопления, ₸"><input inputMode="decimal" name="saving" placeholder="0"/></Field>
            <Field title="Сумма изменения, ₸"><input inputMode="decimal" name="shock" placeholder="0"/></Field>
          </div>
          <div className="form-grid"><Field title="Горизонт"><select name="months" defaultValue="12">{horizonsMonths.map(m=>option(String(m),m<12?m+' мес.':m/12+' г.'))}</select></Field>
          <Field title="Сценарий"><select value={scenario} onChange={e=>selectScenario(e.target.value as ScenarioKind)}>{Object.entries(scenarios).map(([id,label])=>option(id,label))}</select></Field></div>
        </Form>
        {simulation&&last&&<><div className="flow-totals"><div><span>Капитал сейчас</span><strong>{money(simulation.actual)}</strong></div>
          <div><span>Капитал по сценарию</span><strong>{money(last.capital)}</strong></div></div>
          <p>Минимум свободных средств {money(simulation.low)} · Обязательства сейчас {money(simulation.liabilities)}</p>
          <p>Свободный остаток {money(last.balance)} · Резервы сейчас {money(simulation.actualReserve)} · Дополнительно выделено {money(last.committed)}</p>
          {last.day!==ctx.data.asOf&&<BalanceChart points={[{day:ctx.data.asOf,balance:simulation.actual},...simulation.rows.map(row=>({day:row.day,balance:row.capital}))]} predicted/>}
          {simulation.goals.map(g=><Row key={g.id} icon={TrendingUp} title={ctx.data.funds.find(f=>f.id===ctx.data.goals.find(x=>x.id===g.id)?.fundId)?.name??'Цель'}
            detail={g.reached?'В модели достигается':'В модели не достигается'} right={money(g.projected)+' / '+money(g.target)}/>)}</>}
      </Section>
    </div>
  </>;
}

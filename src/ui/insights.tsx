import { useMemo, useState } from 'react';
import { Activity, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CalendarDays, ChartNoAxesCombined, CircleAlert, Gauge, Layers3, Plus, Target, TrendingUp, Wallet } from 'lucide-react';
import { addDays, analytics, balanceSeries, budgetReports, cashFlowSeries, comparePeriods, current, eventStatus, forecast, horizons, monthlyDate, parseKzt, sum, withOccurrences, validateBudgets, validateExpensePlans } from '../index.js';
import type { Horizon, Period, Scenario } from '../index.js';
import { incomeNames, money, raw, shortDate, signed, uid } from '../local/data.js';
import { BalanceChart, FlowChart, SpendingDonut } from './visuals.js';
import { eventDirection, eventIdentity, expenseIdentity } from './identity.js';
import { Empty, Field, Form, IconBox, LinkButton, Meter, Row, Section, Tabs, Title, option, percentage, value } from './kit.js';
import type { Context } from './kit.js';
import { EntryRow, operationForm } from './operations.js';
import { AllocationPrompt } from './intelligence.js';

const month = (day: string) => day.slice(0, 7) + '-01';
const periodMonth = (day: string) => ({ start: month(day), end: monthlyDate(month(day), 1) });
const category = (ctx: Context, id: string | undefined) => ctx.data.ledger.categories.find(item => item.id === id)?.name ?? 'Без категории';
function calculateForecast(ctx: Context, horizon: Horizon, scenario: Scenario = 'base') {
  const { asOf, ledger, events, reserves, expensePlans, historyCoverage, goals, funds, contributions } = withOccurrences(ctx.data,addDays(ctx.data.asOf,horizon));
  return forecast({ asOf, ledger, events, reserves, plans: expensePlans, coverage: historyCoverage, horizon, scenario, goalPlan: { goals, funds, contributions } });
}
function eventName(ctx: Context, event: Context['data']['events'][number]) {
  return event.title ?? (event.salary ? 'Зарплата' : event.kind === 'income' && event.incomeKind ? incomeNames[event.incomeKind] : category(ctx, event.categoryId));
}

export function Home({ ctx }: { ctx: Context }) {
  const { data } = ctx;
  const report = analytics(data.ledger, periodMonth(data.asOf), { asOf: data.asOf });
  const projection = calculateForecast(ctx, 30);
  const balance = projection.snapshot;
  const ready = data.ledger.accounts.length > 0;
  const hasProjection = ready && (data.events.length > 0 || (data.recurring?.length??0)>0 || data.expensePlans.length > 0 || data.historyCoverage.length > 0);
  const upcoming = withOccurrences(data,addDays(data.asOf,30)).events.filter(event => event.date && event.date >= data.asOf && event.state !== 'cancelled' && eventStatus(event, data.asOf).remaining > 0n)
    .sort((a, b) => a.date!.localeCompare(b.date!)).slice(0, 3);
  const latest = data.ledger.transactions.filter(row => {
    const item = current(row); return !item.void && item.operation.kind !== 'opening' && item.operation.date <= data.asOf;
  }).sort((a, b) => current(b).operation.date.localeCompare(current(a).operation.date) || current(b).recordedAt.localeCompare(current(a).recordedAt)).slice(0, 4);
  return <>
    <Title label={ctx.workspace.name ? 'Финансовый центр · ' + ctx.workspace.name : 'Финансовый центр'}
      detail={new Intl.DateTimeFormat('ru', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(data.asOf + 'T00:00:00Z'))}/>
    <AllocationPrompt ctx={ctx}/>
    <div className="dashboard">
      <div className="stack">
        <article className="balance-hero"><span className="hero-label">Общий баланс</span>
          <div className="hero-amount">{money(balance.actual)}</div>
          <div className="hero-details"><div><span>Свободно</span><strong>{money(balance.free)}</strong></div>
            <div><span>В резерве</span><strong>{money(balance.reserved)}</strong></div></div>
        </article>
        <div className="actions">
          <button className="quick-action highlight" onClick={() => operationForm(ctx)}><Plus size={23}/><span>{ready ? 'Операция' : 'Первый счёт'}</span></button>
          <button className="quick-action" onClick={() => ctx.go('planning')}><CalendarDays size={21}/><span>План</span></button>
          <button className="quick-action" onClick={() => ctx.go('goals')}><Target size={21}/><span>Цели</span></button>
          <button className="quick-action" onClick={() => ctx.go('analytics')}><ChartNoAxesCombined size={21}/><span>Анализ</span></button>
        </div>
        <Section title="Движение за месяц" aside={<LinkButton onClick={() => ctx.go('analytics')}>Подробнее</LinkButton>}>
          <div className="flow-totals"><div><span className="green-text"><ArrowDownLeft size={15}/> Доходы</span><strong>{money(report.totalIncome)}</strong>
            <Meter label="Доля доходов" value={percentage({ numerator: report.totalIncome, denominator: report.totalIncome + report.gross || 1n })}/></div>
            <div><span className="red-text"><ArrowUpRight size={15}/> Расходы</span><strong>{money(report.cashActual)}</strong>
            <Meter warning label="Доля расходов" value={percentage({ numerator: report.gross, denominator: report.totalIncome + report.gross || 1n })}/></div></div>
        </Section>
        <Section className="home-recent" title="Последние операции" aside={<LinkButton onClick={() => ctx.go('operations')}>Журнал</LinkButton>}>{latest.length ?
          latest.map(row => <EntryRow key={row.id} ctx={ctx} transaction={row}/>) : <Empty icon={ArrowLeftRight} title="Операций ещё нет" text="Здесь появятся ваши доходы и расходы."/>}</Section>
      </div>
      <div className="stack">
        <Section className="home-forecast" title="Прогноз остатка" aside={<LinkButton onClick={() => ctx.go('forecast')}>30 дней</LinkButton>}>{hasProjection ?
          <><div className="section-amount green-text">{money(projection.days.at(-1)!.balance)}</div><p className="muted">Базовый сценарий</p>
            <BalanceChart points={projection.days} compact predicted/></> :
          <Empty icon={TrendingUp} title="Добавьте план расходов" text="Прогноз появится, когда будут данные о планах."/>}</Section>
        <Section className="home-events" title="Ближайшие события" aside={<LinkButton onClick={() => ctx.go('planning')}>Календарь</LinkButton>}>
          {upcoming.length ? upcoming.map(event => <Row key={event.id} {...eventIdentity(event)} title={eventName(ctx, event)} detail={eventDirection(event) + ' · ' + shortDate(event.date!)}
            right={signed(eventStatus(event, data.asOf).remaining * (event.kind === 'payment' ? -1n : 1n))} onClick={() => ctx.go('planning')}/>) :
            <Empty icon={CalendarDays} title="Событий нет" text="Добавьте будущий платёж или поступление."/>}
        </Section>
      </div>
    </div>
  </>;
}

function InsightNav({ ctx, page }: { ctx: Context; page: 'analytics'|'budgets'|'forecast' }) {
  return <div className="subnav">{([['analytics','Обзор'], ['budgets','Бюджеты'], ['forecast','Прогноз'], ['reports','Отчёты']] as const).map(([id, name]) =>
    <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => ctx.go(id)}>{name}</button>)}</div>;
}
const ranges = [{ id: 'week', label: '7 дней' }, { id: 'month', label: 'Месяц' }, { id: 'year', label: 'Год' }] as const;
export function Analytics({ ctx }: { ctx: Context }) {
  const [selection, setSelection] = useState<(typeof ranges)[number]['id']>('month');
  const [selectedCategory, choose] = useState<string>();
  const [mode, setMode] = useState<'cash'|'consumption'>('cash');
  const { ledger, asOf } = ctx.data;
  const range: Period = selection === 'week' ? { start: addDays(asOf, -6), end: addDays(asOf, 1) }
    : selection === 'year' ? { start: asOf.slice(0, 4) + '-01-01', end: addDays(asOf, 1) } : { start: month(asOf), end: addDays(asOf, 1) };
  const previous = selection === 'week' ? { start: addDays(range.start, -7), end: range.start } :
    { start: monthlyDate(range.start, selection === 'year' ? -12 : -1), end: range.start };
  const result = analytics(ledger, range, { asOf });
  const coverage = ctx.data.historyCoverage.length ? ctx.data.historyCoverage.map(item => item.period.start).sort().at(-1) : undefined;
  const change = coverage ? comparePeriods(ledger, range, previous, { coveredFrom: coverage, asOf, mode: 'elapsed' }) : undefined;
  const source = mode === 'cash' ? result.byCategory : result.consumptionByCategory;
  const rows = [...source].filter(([, amount]) => amount > 0n).map(([id, amount]) => ({ id, name: category(ctx, id), amount }))
    .sort((a, b) => a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : a.name.localeCompare(b.name));
  const total = sum(rows.map(row => row.amount));
  const points = cashFlowSeries(ledger, range, asOf, selection === 'year' ? 'month' : 'day');
  const series = balanceSeries(ledger, [...new Set([range.start, ...points.map(item => item.day), asOf])].sort());
  return <>
    <Title label="Аналитика" detail="Структура расходов и источники дохода"/><InsightNav ctx={ctx} page="analytics"/>
    <Tabs items={ranges} value={selection} pick={id => { setSelection(id); choose(undefined); }} label="Период аналитики"/>
    <div className="content-grid">
      <Section title="Структура расходов" aside={<select aria-label="Вид расходов" value={mode} onChange={event => { setMode(event.target.value as typeof mode); choose(undefined); }}>
        {option('cash','Списания')}{option('consumption','Потребление')}</select>}>
        {rows.length ? <><SpendingDonut rows={rows} total={total} selected={selectedCategory} choose={id => choose(id === selectedCategory ? undefined : id)}/>
          {rows.map(row => <button key={row.id} className="category-row" aria-pressed={selectedCategory === row.id} onClick={() => choose(row.id === selectedCategory ? undefined : row.id)}>
            <IconBox {...expenseIdentity(row.id)}/><span>{row.name}</span><strong>{money(row.amount)}</strong><small>{Math.round(percentage({numerator: row.amount, denominator: total}))}%</small></button>)}
          {selectedCategory && <div className="inset"><strong>{category(ctx, selectedCategory)}</strong><p>Списания {money(result.byCategory.get(selectedCategory) ?? 0n)} · Потребление {money(result.consumptionByCategory.get(selectedCategory) ?? 0n)}</p></div>}</> :
          <Empty icon={ChartNoAxesCombined} title="Расходов за период нет"/>}
      </Section>
      <div className="stack">
        <Section title="Источники поступлений">{Object.entries(result.income).map(([id, amount]) => <Row key={id} icon={ArrowDownLeft}
          title={incomeNames[id as keyof typeof incomeNames]} right={money(amount)}/>)}
          <div className="inset"><span className="muted">Доля самостоятельного заработка</span>
            <strong>{result.earnedShare ? percentage(result.earnedShare).toLocaleString('ru') + '%' : 'Недостаточно данных'}</strong></div>
        </Section>
        <Section title="Сравнение периодов">{change ? <p>Изменение расходов: <strong>{signed(change.change)}</strong></p> :
          <p className="muted">Для сопоставления требуется подтверждённое покрытие обоих периодов.</p>}
          <p>Выбранный период <strong>{money(result.cashActual)}</strong></p>
          <p>Предыдущий период <strong>{money(analytics(ledger, previous).cashActual)}</strong></p>
        </Section>
      </div>
      <Section title="Доходы и расходы">{points.length ? <FlowChart points={points}/> : <Empty icon={Activity} title="Движений за период нет"/>}</Section>
      <Section title="Динамика баланса">{ledger.accounts.length ? <BalanceChart points={series}/> : <Empty icon={Wallet} title="Добавьте первый счёт"/>}</Section>
    </div>
  </>;
}

function budgetForm(ctx: Context, id?: string) {
  const existing = ctx.data.budgets.find(item => item.id === id);
  ctx.show(<Form title={existing ? 'Изменить бюджет' : 'Новый бюджет'} onSubmit={async form => {
    const item = { id: id ?? uid(), cadence: value(form,'cadence') as 'day'|'week'|'month', categoryId: value(form,'category') || undefined,
      start: value(form,'start'), end: value(form,'end') || undefined, limit: parseKzt(value(form,'limit')), carry: form.has('carry') };
    await ctx.mutate(data => { const budgets = [...data.budgets.filter(row => row.id !== item.id), item]; validateBudgets(data.ledger, budgets); return { ...data, budgets }; });
    ctx.close(); ctx.notify('Бюджет сохранён');
  }}>
    <Field title="Категория"><select name="category" defaultValue={existing?.categoryId ?? ''}>{option('','Общий бюджет')}{ctx.data.ledger.categories.filter(item => item.direction === 'expense' && !item.archived).map(item => option(item.id,item.name))}</select></Field>
    <Field title="Лимит"><input name="limit" inputMode="decimal" required defaultValue={existing && raw(existing.limit)}/></Field>
    <Field title="Период"><select name="cadence" defaultValue={existing?.cadence ?? 'month'}>{option('day','День')}{option('week','Неделя')}{option('month','Месяц')}</select></Field>
    <div className="form-grid"><Field title="Начало"><input type="date" required name="start" defaultValue={existing?.start ?? month(ctx.data.asOf)}/></Field>
      <Field title="Конец · не включён"><input type="date" name="end" defaultValue={existing?.end}/></Field></div>
    <label className="check"><input type="checkbox" name="carry" defaultChecked={existing?.carry}/>Переносить неиспользованный остаток</label>
  </Form>);
}
export function Budgets({ ctx }: { ctx: Context }) {
  const [monthOffset, setMonthOffset] = useState(0);
  const start = monthlyDate(month(ctx.data.asOf), monthOffset);
  const end = monthlyDate(start, 1);
  const rows = budgetReports(ctx.data.ledger, ctx.data.budgets, ctx.data.asOf, { start, end });
  const grouped = new Map(rows.map(row => [row.budget.id, row]));
  if (monthOffset === 0) for (const row of rows) if (row.range.start <= ctx.data.asOf && row.range.end > ctx.data.asOf) grouped.set(row.budget.id, row);
  const shown = [...grouped.values()].sort((a,b) => Number(Boolean(a.budget.categoryId)) - Number(Boolean(b.budget.categoryId)));
  return <><Title label="Бюджеты" detail="Лимиты и фактическое потребление" action={<button className="button primary" onClick={() => budgetForm(ctx)}><Plus size={18}/> Бюджет</button>}/><InsightNav ctx={ctx} page="budgets"/>
    <div className="month-control"><button className="icon-button" aria-label="Предыдущий месяц" onClick={() => setMonthOffset(monthOffset - 1)}>‹</button>
      <strong>{new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(start))}</strong>
      <button className="icon-button" aria-label="Следующий месяц" onClick={() => setMonthOffset(monthOffset + 1)}>›</button></div>
    <Section title="План и факт">{shown.length ? shown.map(row => {
      const state = row.exceeded ? 'over' : row.remaining === 0n ? 'full' :
        row.effectiveLimit > 0n && row.planningActual * 5n >= row.effectiveLimit * 4n ? 'near' : undefined;
      return <button key={row.budget.id} className="budget-row" onClick={() => budgetForm(ctx, row.budget.id)}>
      <span><strong>{row.budget.categoryId ? category(ctx, row.budget.categoryId) : 'Общий бюджет'}</strong><small>{shortDate(row.range.start)} — {shortDate(addDays(row.range.end, -1))}</small></span>
      <span><strong>{money(row.planningActual)} / {money(row.effectiveLimit)}</strong><small>Списано {money(row.cashActual)}</small></span>
      <Meter value={row.effectiveLimit === 0n && row.exceeded ? 100 : percentage(row.utilization)} state={state} label="Использовано"/>
      <small className={state ? 'budget-state ' + state : 'muted'}>
        {state === 'over' ? 'Превышение · ' + money(-row.remaining) : state === 'full' ? 'Лимит достигнут' :
          (state === 'near' ? 'Близко к лимиту · ' : '') + 'Осталось ' + money(row.remaining)}
      </small>
    </button>; }) : <Empty icon={Gauge} title="Лимиты на этот период не заданы" text="Добавьте общий бюджет или лимит категории."/>}</Section>
  </>;
}

function planForm(ctx: Context, categoryId?: string) {
  const existing = ctx.data.expensePlans.find(item => item.categoryId === categoryId);
  ctx.show(<Form title="Регулярный расход" text="Дневная сумма используется как основа прогноза при недостаточной истории." onSubmit={async form => {
    const plan = { categoryId: value(form, 'category'), amountPerDay: parseKzt(value(form,'amount')), start: value(form,'start') };
    await ctx.mutate(data => { const expensePlans = [...data.expensePlans.filter(item => !(existing && item.categoryId === existing.categoryId && item.start === existing.start)), plan];
      validateExpensePlans(data.ledger, expensePlans, data.historyCoverage); return { ...data, expensePlans }; });
    ctx.close();
  }}><Field title="Категория"><select name="category" defaultValue={existing?.categoryId}>{ctx.data.ledger.categories.filter(row => row.direction === 'expense' && !row.archived)
    .map(row => option(row.id,row.name))}</select></Field>
    <Field title="Сумма в день"><input name="amount" required inputMode="decimal" defaultValue={existing && raw(existing.amountPerDay)}/></Field>
    <Field title="Начало"><input name="start" required type="date" defaultValue={existing?.start ?? ctx.data.asOf}/></Field></Form>);
}
const scenarios = [{ id: 'conservative', label: 'Осторожный' }, { id: 'base', label: 'Базовый' }, { id: 'optimistic', label: 'Оптимистичный' }] as const;
export function Forecast({ ctx }: { ctx: Context }) {
  const [horizon, chooseHorizon] = useState<Horizon>(30);
  const [scenario, chooseScenario] = useState<Scenario>('base');
  const result = useMemo(() => calculateForecast(ctx, horizon, scenario), [ctx.data, horizon, scenario]);
  const available = ctx.data.ledger.accounts.length > 0;
  return <><Title label="Прогноз" detail="Ожидаемые остатки и возможный дефицит"/><InsightNav ctx={ctx} page="forecast"/>
    <Tabs items={horizons.map(id => ({ id, label: id + ' дн.' }))} value={horizon} pick={chooseHorizon} label="Горизонт прогноза"/>
    <Tabs items={scenarios} value={scenario} pick={chooseScenario} label="Сценарий прогноза"/>
    <div className="content-grid">
      <Section title="Прогнозный остаток" className="full-span">{available ? <>
        <div className="section-amount green-text">{money(result.days.at(-1)!.balance)}</div><p className="muted">Через {horizon} дн. · фактически сейчас {money(result.snapshot.liquid)}</p>
        <BalanceChart points={result.days.map(point => ({ ...point, markers: point.events.map(({ event, remaining }) => ({
          id: event.id, label: eventDirection(event) + ' · ' + eventName(ctx, event),
          amount: event.kind === 'payment' ? -remaining : remaining,
          tone: event.kind === 'income' ? 'income' as const : event.required ? 'required' as const : 'payment' as const,
        })) }))} predicted/>
        {result.cashGap && <div className="alert"><CircleAlert size={19}/> Возможна нехватка денег · {shortDate(result.cashGap)}</div>}
        {result.coverageIncomplete && <p className="muted">Прогноз использует известные данные. Часть категорий или событий пока без оценки.</p>}
      </> : <Empty icon={TrendingUp} title="Для прогноза нужен счёт"/>}</Section>
      <Section title="Движение по прогнозу">
        <Row icon={ArrowDownLeft} title="Датированные поступления" right={money(sum(result.days.map(row => row.income)))}/>
        <Row icon={ArrowUpRight} title="Запланированные платежи" right={money(sum(result.days.map(row => row.scheduled)))}/>
        <Row icon={Layers3} title="Оценка регулярных расходов" right={money(sum(result.days.flatMap(row => row.estimated.map(item => item.amount))))}/>
        <div className="inset"><span className="muted">Поступления без даты · отдельно</span><strong>{money(result.undatedIncomeTotal)}</strong></div>
      </Section>
      <Section title="Регулярные расходы" aside={<button className="icon-button accent" onClick={() => planForm(ctx)} aria-label="Новый регулярный расход"><Plus size={19}/></button>}>
        {ctx.data.expensePlans.length ? ctx.data.expensePlans.map(row => <Row key={row.categoryId+row.start} icon={CalendarDays}
          title={category(ctx,row.categoryId)} right={money(row.amountPerDay) + ' / день'} onClick={() => planForm(ctx,row.categoryId)}/>) :
          <Empty icon={Gauge} title="Дневные расходы не заданы"/>}
      </Section>
    </div>
  </>;
}

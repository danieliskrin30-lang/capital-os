import { useState } from 'react';
import { CalendarDays, Flag, Landmark, Layers3, Plus, Shield, Target, Wallet } from 'lucide-react';
import { addDays, applySettlements, capital, checkNewReserve, eventStatus, parseKzt, positive, reserveAfterPayment, withOccurrences } from '../index.js';
import type { FinancialEvent, Fund, IncomeKind, RecurringEvent, Reserve } from '../index.js';
import { incomeNames, money, post, raw, shortDate, signed, uid } from '../local/data.js';
import { Empty, Field, Form, LinkButton, Meter, Row, Section, Tabs, Title, option, percentage, value } from './kit.js';
import type { Context } from './kit.js';
import type { GoalCover } from '../local/store.js';
import { coverSource, readGoalCover, themes } from './covers.js';
import { eventDirection, eventIdentity } from './identity.js';

function Nav({ ctx, page }: { ctx: Context; page: 'capital'|'goals'|'planning' }) {
  return <div className="subnav">{([['capital','Обзор'], ['goals','Цели'], ['planning','Планирование'], ['strategy','Стратегия']] as const).map(([id, name]) =>
    <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => ctx.go(id)}>{name}</button>)}</div>;
}
function reserveForm(ctx: Context, fund: Fund) {
  ctx.show(<Form title={'Пополнить · ' + fund.name} text="Резерв уменьшит свободный остаток и сохранит общий баланс." onSubmit={async form => {
    const item: Reserve = { id: uid(), accountId: value(form,'account'), amount: parseKzt(value(form,'amount')), activatedOn: ctx.data.asOf, target: 'fund', targetId: fund.id };
    await ctx.mutate(data => { checkNewReserve(data.ledger, data.asOf, data.reserves, item); return { ...data, reserves: [...data.reserves, item] }; });
    ctx.close(); ctx.notify('Средства выделены');
  }}><Field title="Счёт"><select name="account" required>{ctx.data.ledger.accounts.filter(item => item.liquid && !item.archived).map(item => option(item.id,item.name))}</select></Field>
    <Field title="Сумма резерва"><input name="amount" inputMode="decimal" required/></Field></Form>);
}
function createFund(ctx: Context, goal = false) {
  ctx.show(<Form title={goal ? 'Новая финансовая цель' : 'Новый фонд'} onSubmit={async form => {
    const fund: Fund = { name: value(form,'name'), id: uid(), kind: (value(form,'kind') || 'custom') as Fund['kind'] };
    if (!fund.name) throw new Error('Введите название.');
    const target = goal ? positive(parseKzt(value(form,'amount'))) : 0n;
    const targetDate = value(form,'date') || undefined;
    const monthlyAnchor = value(form,'anchor') || undefined;
    await ctx.mutate(data => {
      const result = { ...data, funds: [...data.funds, fund], goals: goal ? [...data.goals, { id: uid(), fundId: fund.id, target, targetDate, monthlyAnchor }] : data.goals };
      capital(result.ledger, result.asOf, result); return result;
    });
    ctx.close(); ctx.notify(goal ? 'Цель создана' : 'Фонд создан');
  }}><Field title={goal ? 'Название цели' : 'Название фонда'}><input name="name" required maxLength={60}/></Field>
    {goal ? <><Field title="Целевая сумма"><input name="amount" inputMode="decimal" required/></Field>
      <div className="form-grid"><Field title="К какой дате"><input name="date" type="date"/></Field>
        <Field title="Дата первого взноса"><input name="anchor" type="date"/></Field></div></> :
      <Field title="Назначение"><select name="kind">{option('custom','Свой фонд')}{option('emergency','Финансовая подушка')}{option('gifts','Подарки')}{option('education','Образование')}{option('business','Бизнес')}</select></Field>}
  </Form>);
}
function fundDetails(ctx: Context, fund: Fund) {
  const active = ctx.data.reserves.filter(item => item.target === 'fund' && item.targetId === fund.id && !item.releasedOn);
  ctx.show(<div className="detail"><h2>{fund.name}</h2>
    {active.map(reserve => <Row key={reserve.id} icon={Wallet} title={ctx.data.ledger.accounts.find(row => row.id === reserve.accountId)?.name ?? 'Счёт'}
      right={money(reserve.amount)} onClick={() => ctx.show(<Form title="Освободить резерв?" text="Деньги снова станут свободными." submit="Освободить" onSubmit={async () => {
        await ctx.mutate(data => ({ ...data, reserves: data.reserves.map(item => item.id === reserve.id ? { ...item, releasedOn: data.asOf } : item) })); ctx.close();
      }}/>)}/>)}
    {ctx.data.ledger.accounts.some(item => item.liquid && !item.archived) && <button className="button primary" onClick={() => reserveForm(ctx, fund)}><Plus size={18}/> Пополнить фонд</button>}
    {!active.length && !ctx.data.ledger.accounts.some(item => item.liquid && !item.archived) && <p>Для пополнения добавьте счёт, доступный для расходов.</p>}
  </div>);
}
export function Capital({ ctx }: { ctx: Context }) {
  const result = capital(ctx.data.ledger, ctx.data.asOf, ctx.data);
  return <><Title label="Капитал" detail="Накопления, резервы и обязательства" action={<button className="button primary" onClick={() => createFund(ctx)}><Plus size={18}/> Фонд</button>}/><Nav ctx={ctx} page="capital"/>
    <div className="content-grid">
      <article className="balance-hero full-span capital-hero"><span className="hero-label">Чистый капитал</span><div className="hero-amount">{money(result.snapshot.netWorth)}</div>
        <div className="hero-details"><div><span>Подушка</span><strong>{money(result.emergency)}</strong></div><div><span>В резерве</span><strong>{money(result.snapshot.reserved)}</strong></div></div></article>
      <Section title="Фонды и резервы">{result.funds.length ? result.funds.map(fund => <Row key={fund.id}
        icon={fund.kind === 'emergency' ? Shield : Layers3} title={fund.name} detail={fund.unbacked ? 'Не покрыто ' + money(fund.unbacked) : 'Обеспеченный резерв'}
        right={money(fund.backed)} onClick={() => fundDetails(ctx,fund)}/>) : <Empty icon={Layers3} title="Добавьте первый фонд"/>}</Section>
      <Section title="Обязательства">{ctx.data.ledger.liabilities.length ? ctx.data.ledger.liabilities.map(item => <Row key={item.id} icon={Landmark}
        title={item.name} right={money(result.snapshot.liabilities.get(item.id) ?? 0n)}/>) : <Empty icon={Landmark} title="Обязательств нет"/>}
        <LinkButton onClick={() => ctx.go('planning')}>План платежей</LinkButton></Section>
    </div></>;
}
function goalCover(ctx: Context, id: string): GoalCover | null {
  const saved = ctx.workspace.goalCovers?.[id];
  return saved !== undefined ? saved : ctx.demo && id === 'travel' ? { type:'theme', theme:'dawn' } : null;
}
function coverForm(ctx: Context, id: string) {
  const initial = goalCover(ctx,id);
  ctx.show(<Form title="Обложка цели" text="Выберите встроенную тему или загрузите изображение с устройства." onSubmit={async form => {
    const selected = value(form,'theme');
    const file = form.get('image');
    const cover: GoalCover | null = selected === 'local' ? file instanceof File && file.size ? await readGoalCover(file) :
      initial?.type === 'local' ? initial : null :
      selected === 'dawn' || selected === 'lake' ? { type:'theme' as const, theme:selected } : null;
    if (selected === 'local' && !cover) throw new Error('Выберите файл изображения.');
    await ctx.save(work => ({ ...work, goalCovers: { ...work.goalCovers, [id]: cover } }));
    ctx.close(); ctx.notify('Обложка сохранена');
  }}>
    <Field title="Оформление"><select name="theme" defaultValue={initial?.type === 'theme' ? initial.theme : initial?.type ?? ''}>
      {option('','Без обложки')}{Object.entries(themes).map(([key,theme]) => option(key,theme.label))}{option('local','Своё изображение')}
    </select></Field>
    <Field title="Изображение с устройства"><input name="image" type="file" accept="image/png,image/jpeg,image/webp"/></Field>
  </Form>);
}
export function Goals({ ctx }: { ctx: Context }) {
  const result = capital(ctx.data.ledger, ctx.data.asOf, ctx.data);
  return <><Title label="Финансовые цели" detail="Прогресс по обеспеченным накоплениям" action={<button className="button primary" onClick={() => createFund(ctx,true)}><Plus size={18}/> Цель</button>}/><Nav ctx={ctx} page="goals"/>
    <div className="content-grid">{result.goals.length ? result.goals.map(goal => {
      const fund = result.funds.find(item => item.id === goal.fundId)!;
      const cover = goalCover(ctx,goal.id);
      const progress = percentage(goal.progress);
      return <Section key={goal.id} className="goal-card">
        <div className={'goal-heading' + (cover ? ' has-cover' : '')}>
          {cover && <img src={coverSource(cover)} alt="" className="goal-cover"/>}
          <h2>{fund.name}</h2><span className="goal-percent">{progress.toLocaleString('ru-RU')}%</span>
        </div>
        <div className="section-amount">{money(goal.backed)}</div><p className="muted">из {money(goal.target)}{goal.targetDate ? ' · до ' + shortDate(goal.targetDate) : ''}</p>
        <Meter value={progress} label="Прогресс накопления"/>
        <p className={goal.reached ? 'green-text' : 'muted'}>{goal.reached ? 'Цель достигнута' : 'Осталось ' + money(goal.left)}</p>
        {goal.unbacked > 0n && <p className="alert">Без покрытия {money(goal.unbacked)}</p>}
        {goal.requiredInstallment !== undefined && !goal.reached && <p>Необходимый взнос <strong>{money(goal.requiredInstallment)}</strong> в месяц</p>}
        {goal.projectedDate && <p className="muted">По плану к {shortDate(goal.projectedDate)}</p>}
        <div className="goal-actions"><LinkButton onClick={() => fundDetails(ctx, fund)}>Управлять фондом</LinkButton>
          <LinkButton onClick={() => coverForm(ctx,goal.id)}>Обложка</LinkButton>
          {ctx.data.ledger.accounts.some(a=>a.liquid&&!a.archived)&&!goal.reached&&<LinkButton onClick={()=>ctx.show(<Form title="Будущий взнос" submit="Запланировать" onSubmit={async form=>{
            const item={id:uid(),goalId:goal.id,accountId:value(form,'account'),date:value(form,'date'),amount:positive(parseKzt(value(form,'amount'))),state:'planned' as const};
            if(item.date<=ctx.data.asOf)throw new Error('Выбери будущую дату.');
            await ctx.mutate(data=>({...data,contributions:[...data.contributions,item]}));ctx.close();
          }}>
            <Field title="Счёт"><select name="account" required>{ctx.data.ledger.accounts.filter(a=>a.liquid&&!a.archived).map(a=>option(a.id,a.name))}</select></Field>
            <Field title="Сумма"><input name="amount" inputMode="decimal" required/></Field>
            <Field title="Дата взноса"><input name="date" type="date" min={addDays(ctx.data.asOf,1)} required/></Field>
          </Form>)}>Запланировать взнос</LinkButton>}</div>
      </Section>;
    }) : <Section className="full-span"><Empty icon={Target} title="Целей пока нет" text="Выделяйте средства из доступного остатка и отслеживайте прогресс."/></Section>}</div></>;
}

function eventForm(ctx: Context) { ctx.show(<EventForm ctx={ctx}/>); }
function EventForm({ ctx }: { ctx: Context }) {
  const [kind, setKind] = useState<'income'|'payment'|'reminder'>('payment');
  return <Form title="Новое событие" onSubmit={async form => {
    const event: FinancialEvent = { id: uid(), kind, amount: kind==='reminder'?0n:positive(parseKzt(value(form,'amount'))), title:value(form,'title')||undefined, date: value(form,'date') || null,
      state: form.has('confirmed') ? 'confirmed' : 'planned', settled: 0n, required: kind === 'payment' && form.has('required'),
      incomeKind: kind === 'income' ? value(form,'income') as IncomeKind : undefined,
      categoryId: kind === 'payment' ? value(form,'category') : undefined, salary: kind === 'income' && value(form,'income') === 'earned' && form.has('salary') };
    eventStatus(event, ctx.data.asOf);
    const cadence=value(form,'cadence');
    await ctx.mutate(data => {
      if(!cadence)return {...data,events:[...data.events,event]};
      if(!event.date||!event.title) throw new Error('Для повторения укажи дату и название.');
      const rule:RecurringEvent={id:event.id,name:event.title,anchor:event.date,end:value(form,'end')||undefined,interval:1,
        cadence:cadence as RecurringEvent['cadence'],template:{...event}};
      return {...data,recurring:[...(data.recurring??[]),rule]};
    }); ctx.close();
  }}>
    <Tabs items={[{id:'payment',label:'Платёж'},{id:'income',label:'Поступление'},{id:'reminder',label:'Напоминание'}]} value={kind} pick={setKind} label="Тип события"/>
    <Field title="Название"><input name="title" maxLength={100} placeholder="Например, аренда или подписка"/></Field>
    {kind!=='reminder'&&<Field title="Сумма"><input required inputMode="decimal" name="amount"/></Field>}
    <Field title={kind === 'income' ? 'Дата · необязательно' : 'Дата'}><input name="date" type="date" required={kind !== 'income'}/></Field>
    <Field title="Повторять"><select name="cadence" aria-label="Повторять">{option('','Разовое событие')}{option('day','Ежедневно')}{option('week','Еженедельно')}{option('month','Ежемесячно')}{option('year','Ежегодно')}</select></Field>
    <Field title="Повторять до · необязательно"><input name="end" type="date"/></Field>
    {kind === 'payment' ? <><Field title="Категория"><select name="category" required>{ctx.data.ledger.categories.filter(row => row.direction === 'expense' && !row.archived).map(row => option(row.id,row.name))}</select></Field>
      <label className="check"><input name="required" type="checkbox" defaultChecked/>Обязательный платёж</label></> : kind==='income' ?
      <><Field title="Тип поступления"><select name="income">{Object.entries(incomeNames).map(([id,name]) => option(id,name))}</select></Field>
        <label className="check"><input name="salary" type="checkbox"/>Зарплата</label></>:null}
    <label className="check"><input name="confirmed" type="checkbox"/>Дата или сумма подтверждены</label>
  </Form>;
}
function settlementForm(ctx: Context, event: FinancialEvent) {
  ctx.show(<Form title={event.kind === 'payment' ? 'Подтвердить оплату' : 'Подтвердить поступление'} text="Можно указать часть суммы. В журнале появится фактическая операция." onSubmit={async form => {
    const amount = positive(parseKzt(value(form,'amount')));
    const accountId = value(form,'account');
    const day = value(form,'date');
    const id = uid();
    await ctx.mutate(data => {
      const current = data.events.find(item => item.id === event.id) ?? (event.date?withOccurrences(data,event.date,event.date).events.find(item=>item.id===event.id):undefined);
      if (!current || current.state === 'cancelled' || amount > eventStatus(current, data.asOf).remaining) throw new Error('Сумма больше доступного остатка события.');
      const next = post(data, current.kind === 'income' ? { kind: 'income', amount, accountId, date: day, incomeKind: current.incomeKind! } :
        { kind: 'expense', amount, accountId, date: day, categoryId: current.categoryId!, scheduledEventId: event.id, essential: current.required }, id, id);
      const settlements = [...data.settlements, { eventId: event.id, transactionId: id, amount }];
      const stored=data.events.some(item=>item.id===current.id)?data.events:[...data.events,current];
      const events=applySettlements(stored,settlements,next.ledger,data.asOf);
      const settled=events.find(item=>item.id===event.id)!;
      const reserves=settled.kind==='payment'?reserveAfterPayment(data,settled,amount):data.reserves;
      return { ...next, settlements, events, reserves };
    });
    ctx.close(); ctx.notify('Операция проведена');
  }}>
    <Field title="Сумма"><input name="amount" required inputMode="decimal" defaultValue={raw(event.amount - event.settled)}/></Field>
    <Field title="Счёт"><select name="account" required>{ctx.data.ledger.accounts.filter(item => !item.archived && (!event.accountId || item.id === event.accountId)).map(item => option(item.id,item.name))}</select></Field>
    <Field title="Дата операции"><input name="date" required type="date" defaultValue={ctx.data.asOf} max={ctx.data.asOf}/></Field>
  </Form>);
}
const statusNames = { planned: 'Запланировано', confirmed: 'Подтверждено', cancelled: 'Отменено', settled: 'Проведено', delayed: 'Просрочено' };
export function Planning({ ctx }: { ctx: Context }) {

  const [view, setView] = useState<'calendar'|'list'>('calendar');
  const [selected, select] = useState<string>();
  const first = ctx.data.asOf.slice(0,7) + '-01';
  const [offset, setOffset] = useState(0);
  const start = new Date(first + 'T00:00:00Z');
  start.setUTCMonth(start.getUTCMonth() + offset);
  const monthStart = start.toISOString().slice(0,10);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const length = Math.round((end.getTime() - start.getTime()) / 86400000);
  const days = Array.from({length}, (_,index) => addDays(monthStart,index));
  const rangeStart=view==='list'?addDays(ctx.data.asOf,-31):monthStart;
  const rangeEnd=view==='list'?addDays(ctx.data.asOf,90):addDays(monthStart,length-1);
  const sorted=withOccurrences(ctx.data,rangeEnd,rangeStart).events.sort((a,b)=>(a.date??'9999').localeCompare(b.date??'9999'));
  const eventsFor = (events: FinancialEvent[]) => events.length ? events.map(event => {
    const status = eventStatus(event, ctx.data.asOf);
    const title = event.title || (event.kind==='reminder'?'Напоминание':event.salary ? 'Зарплата' : event.kind === 'income' && event.incomeKind ? incomeNames[event.incomeKind] :
      ctx.data.ledger.categories.find(row => row.id === event.categoryId)?.name ?? 'Платёж');
    return <Row key={event.id} {...eventIdentity(event)} title={title}
      detail={eventDirection(event) + ' · ' + (event.date ? shortDate(event.date) + ' · ' : '') + statusNames[status.status]}
      right={event.kind!=='reminder'&&<strong className={'event-amount ' + eventIdentity(event).tone}>{signed(event.kind === 'payment' ? -status.remaining : status.remaining)}</strong>}
      onClick={() => ctx.show(<div className="detail"><h2>{title}</h2><p>{statusNames[status.status]}</p>
        <div className="detail-value">{money(status.remaining)}</div>{event.settled > 0n && <p>Проведено {money(event.settled)}</p>}
        {status.remaining > 0n && status.status !== 'cancelled' && ctx.data.ledger.accounts.some(item => !item.archived && (!event.accountId || item.id === event.accountId)) &&
          <button className="button primary" onClick={() => settlementForm(ctx,event)}>Провести операцию</button>}
        {status.remaining > 0n && status.status !== 'cancelled' && <button className="button danger" onClick={() => ctx.show(<Form title="Отменить остаток события?"
          submit="Отменить событие" onSubmit={async () => { await ctx.mutate(data => ({ ...data,
            events: [...data.events.filter(item=>item.id!==event.id),{...event,state:'cancelled'}],
            reserves: data.reserves.map(item => item.target === 'event' && item.targetId === event.id && !item.releasedOn ? { ...item, releasedOn: data.asOf } : item),
          })); ctx.close(); }}/>)}>
          Отменить событие</button>}
      </div>)}/>;
  }) : <Empty icon={CalendarDays} title="Событий нет"/>;
  return <><Title label="Планирование" detail="Календарь платежей и ожидаемых поступлений" action={<button className="button primary" onClick={() => eventForm(ctx)}><Plus size={18}/> Событие</button>}/><Nav ctx={ctx} page="planning"/>
    <Tabs items={[{id:'calendar',label:'Календарь'},{id:'list',label:'Список'}]} value={view} pick={setView} label="Вид планирования"/>
    <div className="content-grid">
      {!!ctx.data.recurring?.length&&<Section title="Регулярные правила">
        {ctx.data.recurring.map(rule=><Row key={rule.id} icon={CalendarDays} title={rule.name}
          detail={rule.end?'До '+shortDate(rule.end):{day:'Ежедневно',week:'Еженедельно',month:'Ежемесячно',year:'Ежегодно'}[rule.cadence]}
          onClick={()=>ctx.show(<Form title="Завершить повторение?" text="Созданные и проведённые события сохранятся." submit="Завершить" onSubmit={async()=>{
            await ctx.mutate(data=>({...data,recurring:data.recurring?.filter(item=>item.id!==rule.id)}));ctx.close();
          }}/>)}/>)}
      </Section>}
      {view === 'calendar' && <Section title="Календарь"><div className="month-control"><button className="icon-button" aria-label="Предыдущий месяц" onClick={() => {setOffset(offset - 1);select(undefined);}}>‹</button>
        <strong>{new Intl.DateTimeFormat('ru',{month:'long',year:'numeric',timeZone:'UTC'}).format(start)}</strong>
        <button className="icon-button" aria-label="Следующий месяц" onClick={() => {setOffset(offset + 1);select(undefined);}}>›</button></div>
        <div className="calendar">{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day => <span key={day}>{day}</span>)}
          {Array.from({length:(start.getUTCDay()+6)%7},(_,index) => <div key={index}/>)}
          {days.map(day => {
            const directions = [...new Set(sorted.filter(row => row.date === day && row.state !== 'cancelled').map(eventDirection))];
            return <button key={day} aria-label={[shortDate(day), ...directions].join(' · ')} aria-current={day === ctx.data.asOf ? 'date' : undefined}
              aria-pressed={selected === day} onClick={() => select(selected === day ? undefined : day)}>
              {Number(day.slice(-2))}<span className="calendar-markers" aria-hidden="true">{directions.map(direction =>
                <i key={direction} className={direction === 'Обязательство' ? 'required' : direction === 'Расход' ? 'payment' : 'income'}/>)}</span>
            </button>;
          })}</div>
          <div className="calendar-legend"><span><i className="income"/>Поступления</span><span><i className="payment"/>Расходы</span><span><i className="required"/>Обязательства</span></div>
        </Section>}
      <Section title={selected && view === 'calendar' ? shortDate(selected) : 'Датированные события'}>{eventsFor(sorted.filter(row => row.date && (view === 'list' ||
        (selected ? row.date === selected : row.date >= monthStart && row.date < end.toISOString().slice(0,10)))))}</Section>
      <Section title="Поступления без даты"><Flag size={19} className="green-text"/>{eventsFor(sorted.filter(row => row.kind === 'income' && !row.date))}</Section>
    </div></>;
}

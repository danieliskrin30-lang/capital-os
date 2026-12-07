import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, CalendarDays, Check, CircleDollarSign, History, List, Plus, Search, Wallet } from 'lucide-react';
import { accounting, active, current, parseKzt, quickExpense } from '../index.js';
import type { Account, Operation, Transaction } from '../index.js';
import { applyLedger, createAccount, incomeNames, money, post, raw, reconcileAccount, shortDate, signed, uid } from '../local/data.js';
import { Empty, Field, Form, LinkButton, Row, Section, Tabs, Title, option, value } from './kit.js';
import type { Context } from './kit.js';
import { AllocationPrompt } from './intelligence.js';
import { accountIdentity, expenseIdentity, transferIdentity } from './identity.js';

const accountNames = { bank:'Банковский счёт', cash:'Наличные', savings:'Накопительный счёт' };
const kinds = { expense: 'Расход', income: 'Поступление', transfer: 'Перевод', refund: 'Возврат', adjustment: 'Корректировка',
  opening: 'Начальный остаток', borrow: 'Получение займа', repay: 'Погашение', opening_debt: 'Начальный долг' };
type Entry = 'expense' | 'income' | 'transfer' | 'refund';

export function accountForm(ctx: Context) {
  ctx.show(<Form title="Новый счёт" onSubmit={async form => {
    const account: Account = { id: uid(), kind: value(form, 'type') as Account['kind'], name: value(form, 'name'), openedOn: value(form, 'date'), liquid: !form.has('nonLiquid') };
    const opening = parseKzt(value(form, 'balance') || '0');
    await ctx.mutate(data => createAccount(data, account, opening));
    ctx.close(); ctx.notify('Счёт создан');
  }}>
    <Field title="Название счёта"><input name="name" required maxLength={60} placeholder="Например, Основной счёт"/></Field>
    <Field title="Тип счёта"><select name="type">{option('bank','Банковский счёт')}{option('cash','Наличные')}{option('savings','Накопительный счёт')}</select></Field>
    <label className="check"><input type="checkbox" name="nonLiquid"/>Исключить счёт из свободного остатка</label>
    <Field title="Начальный остаток"><input inputMode="decimal" name="balance" placeholder="0 ₸"/></Field>
    <Field title="Дата открытия"><input name="date" type="date" required defaultValue={ctx.data.asOf} max={ctx.data.asOf}/></Field>
  </Form>);
}
export function operationForm(ctx: Context, options: { kind?: Entry; accountId?: string; hint?: { amount?: bigint; categoryId?: string }; transaction?: Transaction } = {}) {
  if (ctx.data.ledger.accounts.every(account => account.archived)) { accountForm(ctx); return; }
  ctx.show(<OperationForm ctx={ctx} {...options}/>);
}
function OperationForm({ ctx, kind: initialKind, accountId, hint, transaction }: {
  ctx: Context; kind?: Entry; accountId?: string; hint?: { amount?: bigint; categoryId?: string }; transaction?: Transaction;
}) {
  const existing = transaction ? current(transaction) : undefined;
  const old = existing?.operation;
  const accounts = ctx.data.ledger.accounts.filter(account => !account.archived);
  const allowed: Entry[] = ['expense','income','transfer','refund'];
  const originalKind = allowed.find(item => item === old?.kind);
  const [kind, setKind] = useState<Entry>(originalKind ?? initialKind ?? 'expense');
  const [key] = useState(uid);
  const expenseCategories = ctx.data.ledger.categories.filter(item => item.direction === 'expense' && !item.archived);
  const purchases = active(ctx.data.ledger).filter(row => row.operation.kind === 'expense');
  return <Form title={transaction ? 'Изменить операцию' : 'Новая операция'} onSubmit={async form => {
    const base = { accountId: value(form, 'account'), date: value(form, 'date'), amount: parseKzt(value(form, 'amount')), note: value(form, 'note') || undefined };
    let operation: Operation;
    switch (kind) {
      case 'expense':
        operation = { ...base, kind, categoryId: value(form, 'category'), essential: form.has('essential'), coverageDays: value(form, 'coverage') ? Number(value(form, 'coverage')) : undefined };
        if (old?.kind === 'expense' && old.allocations && old.date === base.date && old.amount === base.amount) operation.allocations = old.allocations;
        if (old?.kind === 'expense') { operation.oneOff = old.oneOff; operation.payee = old.payee; }
        break;
      case 'income':
        operation = { ...base, kind, incomeKind: value(form, 'income') as keyof typeof incomeNames };
        if (old?.kind === 'income' && old.incomeKind === operation.incomeKind) operation.sourceId = old.sourceId;
        break;
      case 'transfer': operation = { ...base, kind, toAccountId: value(form, 'destination') }; break;
      case 'refund': operation = { ...base, kind, originalId: value(form, 'purchase') }; break;
    }
    await ctx.mutate(data => transaction && existing ? applyLedger(data, {
      action: 'edit', key, id: transaction.id, expectedVersion: existing.version, operation, recordedAt: new Date().toISOString(),
    }) : post(data, operation, key));
    ctx.close(); ctx.notify(transaction ? 'Операция обновлена' : 'Операция сохранена');
  }}>
    <Tabs items={allowed.map(id => ({ id, label: kinds[id] }))} value={kind} pick={setKind} label="Тип операции"/>
    <div className="form-grid"><Field title="Сумма"><input aria-label="Сумма" name="amount" inputMode="decimal" autoComplete="off" required defaultValue={old ? raw(old.amount) : hint?.amount ? raw(hint.amount) : ''} placeholder="0 ₸"/></Field>
      <Field title="Дата"><input name="date" type="date" required defaultValue={old?.date ?? ctx.data.asOf} max={ctx.data.asOf}/></Field></div>
    <Field title={kind === 'transfer' ? 'Со счёта' : 'Счёт'}><select name="account" defaultValue={old && 'accountId' in old ? old.accountId : accountId ?? accounts[0]?.id}>{accounts.map(item => option(item.id, item.name))}</select></Field>
    {kind === 'expense' && <><Field title="Категория"><select required name="category" defaultValue={old?.kind === 'expense' ? old.categoryId : hint?.categoryId ?? ''}>
      {option('', 'Выберите категорию')}{expenseCategories.map(item => option(item.id, item.name))}</select></Field>
      <div className="form-grid"><Field title="Запас на дней"><input type="number" name="coverage" min={1} max={3660} placeholder="1" defaultValue={old?.kind === 'expense' ? old.coverageDays : undefined}/></Field>
      <label className="check"><input name="essential" type="checkbox" defaultChecked={old?.kind === 'expense' && old.essential}/>Обязательный расход</label></div></>}
    {kind === 'income' && <Field title="Тип поступления"><select name="income" defaultValue={old?.kind === 'income' ? old.incomeKind : 'earned'}>{Object.entries(incomeNames).map(([id, label]) => option(id, label))}</select></Field>}
    {kind === 'transfer' && <Field title="На счёт"><select name="destination" defaultValue={old?.kind === 'transfer' ? old.toAccountId : accounts[1]?.id}>{accounts.map(item => option(item.id, item.name))}</select></Field>}
    {kind === 'refund' && <Field title="Исходная покупка"><select required name="purchase" defaultValue={old?.kind === 'refund' ? old.originalId : ''}>{option('', 'Выберите операцию')}{purchases.map(({ id, operation }) => option(id, (operation.note || 'Покупка') + ' · ' + money(operation.amount)))}</select></Field>}
    <Field title="Комментарий"><input name="note" maxLength={200} placeholder="Необязательно" defaultValue={old?.note}/></Field>
  </Form>;
}

export function operationLabel(ctx: Context, operation: Operation) {
  return operation.note || (operation.kind === 'expense' ? ctx.data.ledger.categories.find(item => item.id === operation.categoryId)?.name :
    operation.kind === 'income' ? incomeNames[operation.incomeKind] : undefined) || kinds[operation.kind];
}
export function EntryRow({ ctx, transaction, operation }: { ctx: Context; transaction: Transaction; operation?: Operation }) {
  const op = operation ?? current(transaction).operation;
  const positive = op.kind === 'income' || op.kind === 'refund';
  const negative = op.kind === 'expense';
  const identity = op.kind === 'expense' ? expenseIdentity(op.categoryId) : op.kind === 'transfer' ? transferIdentity : undefined;
  const icon = identity?.icon ?? (positive ? ArrowDownLeft : Wallet);
  const account = 'accountId' in op ? ctx.data.ledger.accounts.find(item => item.id === op.accountId)?.name : undefined;
  return <Row icon={icon} tone={identity?.tone ?? (positive ? 'emerald' : 'slate')} title={operationLabel(ctx, op)} detail={account ?? kinds[op.kind]}
    right={<strong className={positive ? 'green-text' : ''}>{positive ? signed(op.amount) : money(negative ? -op.amount : op.amount)}</strong>}
    onClick={() => ctx.show(<EntryDetail ctx={ctx} transaction={transaction}/>)}/>;
}
function EntryDetail({ ctx, transaction }: { ctx: Context; transaction: Transaction }) {
  const revision = current(transaction);
  const op = revision.operation;
  const canEdit = !revision.void && (op.kind === 'expense' || op.kind === 'income' || op.kind === 'transfer' || op.kind === 'refund') &&
    !ctx.data.settlements.some(item => item.transactionId === transaction.id);
  return <div className="detail"><h2>{operationLabel(ctx, op)}</h2><p>{kinds[op.kind]} · {shortDate(op.date)}</p>
    <div className="detail-value">{money(op.amount)}</div><h3><History size={17}/> История изменений</h3>
    {transaction.revisions.map(item => <Row key={item.version} icon={History}
      title={item.void ? 'Удалено' : item.version === 1 ? 'Создано' : 'Изменено'}
      detail={item.recordedAt.slice(0, 10)} right={money(item.operation.amount)}/>)}
    {canEdit && <div className="button-row"><button className="button secondary" onClick={() => operationForm(ctx, { transaction })}>Изменить</button>
      <button className="button danger" onClick={() => ctx.show(<Form title="Удалить операцию?" text="Остаток будет пересчитан. Запись об удалении сохранится в истории." submit="Подтвердить удаление"
        onSubmit={async () => { await ctx.mutate(data => applyLedger(data, { id: transaction.id, action: 'void', key: uid(), expectedVersion: revision.version, recordedAt: new Date().toISOString() })); ctx.close(); ctx.notify('Операция удалена'); }}/>)}>Удалить</button></div>}
  </div>;
}

type Filter = 'all' | Entry | 'deleted';
export function Operations({ ctx }: { ctx: Context }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [quick, setQuick] = useState('');
  const [account, setAccount] = useState('');
  const [shown,setShown]=useState(120);
  const matching = useMemo(() => ctx.data.ledger.transactions.filter(row => {
    const { operation, void: removed } = current(row);
    return (filter === 'deleted' ? removed : !removed && operation.kind !== 'opening' && (filter === 'all' || operation.kind === filter)) &&
      (!account || ('accountId' in operation && operation.accountId === account) || (operation.kind === 'transfer' && operation.toAccountId === account)) &&
      operationLabel(ctx, operation).toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru'));
  }).sort((a, b) => current(b).operation.date.localeCompare(current(a).operation.date) || current(b).recordedAt.localeCompare(current(a).recordedAt)),
  [ctx.data.ledger, account, filter, query]);
  const grouped = new Map<string, Transaction[]>();
  for (const row of matching.slice(0,shown)) {
    const day = current(row).operation.date;
    const list = grouped.get(day) ?? [];
    list.push(row);
    grouped.set(day, list);
  }
  return <>
    <Title label="Операции" detail="Движение денег по вашим счетам" action={<button className="button primary" onClick={() => operationForm(ctx)}><Plus size={19}/> <span>Операция</span></button>}/>
    <AllocationPrompt ctx={ctx}/>
    <div className="subnav"><button aria-current="page">Журнал</button><button onClick={() => ctx.go('accounts')}>Счета и кошельки</button></div>
    <Section className="quick-panel"><form className="quick" onSubmit={event => {
      event.preventDefault();
      const dictionary = new Map(ctx.data.ledger.categories.filter(item => item.direction === 'expense' && !item.archived)
        .map(item => [item.name.toLocaleLowerCase('ru'), [item.id]]));
      if (dictionary.has('питание')) dictionary.set('продукты', dictionary.get('питание')!);
      const result = quickExpense(quick, dictionary, ctx.data.ledger.accounts[0]?.id);
      operationForm(ctx, { hint: result });
    }}><label><span>Быстрый расход</span><input value={quick} onChange={event => setQuick(event.target.value)} placeholder="Например, Продукты 4090" required/></label><button className="icon-button accent" aria-label="Проверить быстрый расход"><ArrowUpRight size={21}/></button></form></Section>
    <div className="filter-line"><label className="search"><Search size={18}/><input aria-label="Поиск операций" placeholder="Поиск по журналу" value={query} onChange={event => {setQuery(event.target.value);setShown(120);}}/></label><select aria-label="Счёт для фильтра" value={account} onChange={event => {setAccount(event.target.value);setShown(120);}}>
      {option('', 'Все счета')}{ctx.data.ledger.accounts.map(item => option(item.id, item.name))}</select></div>
    <Tabs items={[{ id: 'all', label: 'Все' },{ id: 'income', label: 'Доходы' },{ id: 'expense', label: 'Расходы' },{ id: 'transfer', label: 'Переводы' },{ id: 'refund', label: 'Возвраты' },{ id: 'deleted', label: 'Удалённые' }]} value={filter} pick={item=>{setFilter(item);setShown(120);}} label="Фильтр операций"/>
    {grouped.size ? [...grouped].map(([day, rows]) => <section className="date-group" key={day}><h2><CalendarDays size={15}/>{day === ctx.data.asOf ? 'Сегодня' : shortDate(day)}</h2>
      {rows.map(row => <EntryRow key={row.id} ctx={ctx} transaction={row}/>)}</section>) : <Section><Empty icon={List} title="Операций пока нет" text="Добавьте запись или измените параметры поиска."/></Section>}
    {matching.length>shown&&<button className="button secondary" onClick={()=>setShown(shown+120)}>Показать ещё · {shown} из {matching.length}</button>}
  </>;
}

export function Accounts({ ctx }: { ctx: Context }) {
  const results = accounting(ctx.data.ledger, ctx.data.asOf, ctx.data.reserves);
  return <><Title label="Счета и кошельки" detail="Остатки, переводы и сверка" action={<button className="button primary" onClick={() => accountForm(ctx)}><Plus size={18}/> Счёт</button>}/>
    <div className="subnav"><button onClick={() => ctx.go('operations')}>Журнал</button><button aria-current="page">Счета и кошельки</button></div>
    <Section title="Общий остаток"><div className="section-amount">{money(results.actual)}</div>
      {ctx.data.ledger.accounts.length ? ctx.data.ledger.accounts.map(account => <Row key={account.id} {...accountIdentity(account)} title={account.name} detail={account.kind ? accountNames[account.kind] + (account.liquid ? '' : ' · вне ежедневного бюджета') : account.liquid ? 'Доступен для расходов' : 'Вне ежедневного бюджета'}
        right={<strong>{money(results.accounts.get(account.id) ?? 0n)}</strong>} onClick={() => ctx.show(<div className="detail"><h2>{account.name}</h2><p>Расчётный остаток</p>
          <div className="detail-value">{money(results.accounts.get(account.id) ?? 0n)}</div><button className="button secondary" onClick={() => ctx.show(<Form title="Сверка остатка" text="Сохранение создаст корректировку на разницу с указанным остатком."
            onSubmit={async form => { const observed = parseKzt(value(form,'balance')); await ctx.mutate(data => reconcileAccount(data, account.id, data.asOf, observed)); ctx.close(); ctx.notify('Остаток сверён'); }}>
            <Field title="Фактический остаток"><input required name="balance" inputMode="decimal"/></Field></Form>)}><Check size={18}/> Сверить остаток</button></div>)}/>) :
        <Empty icon={Banknote} title="Добавьте первый счёт" text="Это может быть банковская карта, вклад или наличные."/>}
      {ctx.data.ledger.accounts.filter(account => !account.archived).length > 1 && <LinkButton onClick={() => operationForm(ctx, { kind: 'transfer' })}><CircleDollarSign size={18}/> Перевести между счетами</LinkButton>}
    </Section></>;
}

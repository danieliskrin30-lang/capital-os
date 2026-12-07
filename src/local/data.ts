import { accounting, almatyDate, addDays, execute, exportSnapshot, previewCsv, reconcile, restoreSnapshot, storedMoney } from '../index.js';
import type { Account, Category, FinancialSnapshot, IncomeKind, LedgerCommand, LocalDate, Operation } from '../index.js';

export type Profile = 'personal' | 'demo';
export const today = () => almatyDate(new Date());
export const demoDay = '2026-12-07';
export const uid = () => crypto.randomUUID();
export const incomeNames: Record<IncomeKind, string> = {
  earned: 'Заработок', parental_support: 'Помощь родителей', gift: 'Подарки', other_external: 'Другие поступления',
};
export const money = (amount: bigint) => {
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const fraction = absolute % 100n;
  return (negative ? '−' : '') + new Intl.NumberFormat('ru-KZ').format(absolute / 100n) +
    (fraction ? ',' + String(fraction).padStart(2, '0') : '') + ' ₸';
};
export const raw = (amount: bigint) => money(amount).replace(/[^\d,−]/gu, '').replace('−', '-');
export const signed = (amount: bigint) => amount > 0n ? '+' + money(amount) : money(amount);
export const shortDate = (value: string) => new Intl.DateTimeFormat('ru', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
}).format(new Date(value + 'T00:00:00Z'));

const categories: Category[] = [
  { id: 'food', name: 'Питание', direction: 'expense' }, { id: 'housing', name: 'Жильё', direction: 'expense' },
  { id: 'transport', name: 'Транспорт', direction: 'expense' }, { id: 'health', name: 'Здоровье', direction: 'expense' },
  { id: 'subscriptions', name: 'Подписки', direction: 'expense' }, { id: 'general', name: 'Прочее', direction: 'expense' },
];
export function empty(asOf = today()): FinancialSnapshot {
  return { asOf, ledger: { version: 0, accounts: [], categories, liabilities: [], incomeSources: [], transactions: [], receipts: [] },
    budgets: [], expensePlans: [], historyCoverage: [], events: [], settlements: [], reserves: [], funds: [], goals: [], contributions: [] };
}
export function applyLedger(data: FinancialSnapshot, command: LedgerCommand): FinancialSnapshot {
  return { ...data, ledger: execute(data.ledger, command).ledger };
}
export function post(data: FinancialSnapshot, operation: Operation, key: string = uid(), id: string = uid()) {
  return applyLedger(data, { action: 'create', key, id, operation, recordedAt: new Date().toISOString() });
}
export function createAccount(data: FinancialSnapshot, account: Account, opening: bigint) {
  if (!account.name.trim() || data.ledger.accounts.some(item => item.id === account.id)) throw new Error('Проверьте название счёта.');
  const next = { ...data, ledger: { ...data.ledger, accounts: [...data.ledger.accounts, account] } };
  return opening === 0n ? next : post(next, { kind: 'opening', accountId: account.id, amount: opening, date: account.openedOn });
}
export function reconcileAccount(data: FinancialSnapshot, accountId: string, day: LocalDate, observed: bigint) {
  const { difference } = reconcile(data.ledger, accountId, day, observed);
  return difference === 0n ? data : post(data, {
    kind: 'adjustment', accountId, date: day, amount: storedMoney(difference), reason: 'Сверка остатка', note: 'Сверка остатка',
  });
}
export const viewSnapshot = (data: FinancialSnapshot, profile: Profile) => ({ ...data, asOf: profile === 'demo' ? demoDay : today() });

export type CsvChoice = { row: number; classification: string };
export function commitCsv(data: FinancialSnapshot, csv: string, choices: readonly CsvChoice[]) {
  const preview = previewCsv(csv, data.ledger);
  let next = data;
  const seen = new Set<number>();
  for (const choice of choices) {
    if (seen.has(choice.row)) throw new Error('Строка выбрана повторно.');
    seen.add(choice.row);
    const row = preview.find(item => item.line === choice.row);
    if (!row || row.status !== 'review') throw new Error('Одна из строк больше недоступна для импорта.');
    // Explicit confirmation permits a suspected duplicate. Repeating the same file and row replays the same command.
    const key = JSON.stringify(['csv-v1', row.line, row.day, row.direction, row.amount.toString(), row.accountId, row.description]);
    const existing = next.ledger.receipts.find(item => item.key === key);
    const base = { date: row.day, accountId: row.accountId, amount: row.amount, note: row.description };
    const operation: Operation = row.direction === 'income'
      ? { ...base, kind: 'income', incomeKind: choice.classification as IncomeKind }
      : { ...base, kind: 'expense', categoryId: choice.classification };
    next = post(next, operation, key, existing?.transactionId);
  }
  return next;
}

export function synthetic(): FinancialSnapshot {
  const asOf = demoDay;
  let result = createAccount(empty(asOf), { id: 'bank', kind: 'bank', name: 'Основной счёт', openedOn: '2026-11-01', liquid: true }, 39_000_000n);
  result = createAccount(result, { id: 'cash', kind: 'cash', name: 'Наличные', openedOn: '2026-11-01', liquid: true }, 6_000_000n);
  result = createAccount(result, { id: 'savings', kind: 'savings', name: 'Накопительный', openedOn: '2026-11-01', liquid: true }, 24_000_000n);
  for (const [day, name, amount, id] of [
    ['2026-11-20', 'Аренда', 70000, 'housing'], ['2026-11-24', 'Продукты', 32000, 'food'],
    ['2026-12-02', 'Аренда квартиры', 70000, 'housing'], ['2026-12-03', 'Спортзал', 11000, 'health'],
    ['2026-12-04', 'Годовая подписка', 22000, 'subscriptions'], ['2026-12-05', 'Супермаркет', 19800, 'food'],
    ['2026-12-06', 'Такси', 6200, 'transport'], ['2026-12-07', 'Продукты', 4090, 'food'],
  ] as const) {
    result = post(result, { kind: 'expense', accountId: 'bank', categoryId: id, date: day, amount: BigInt(amount) * 100n,
      note: name, essential: id === 'housing' || id === 'food' });
  }
  result = post(result, { kind: 'income', accountId: 'bank', incomeKind: 'earned', date: '2026-12-05', amount: 20_000_000n, note: 'Зарплата' });
  result = post(result, { kind: 'income', accountId: 'cash', incomeKind: 'parental_support', date: '2026-12-06', amount: 7_000_000n, note: 'Перевод от семьи' });
  return { ...result,
    budgets: [
      { id: 'month', cadence: 'month', start: '2026-12-01', limit: 30_000_000n, carry: false },
      ...([['food', 9_000_000n], ['housing', 7_000_000n], ['health', 2_000_000n], ['subscriptions', 1_800_000n]] as const).map(([id, limit]) => ({
        id: String(id), categoryId: String(id), cadence: 'month' as const, start: '2026-12-01', limit: BigInt(limit), carry: false })),
    ],
    expensePlans: [{ categoryId: 'food', amountPerDay: 300_000n, start: asOf }],
    events: [{ id: 'salary', kind: 'income', date: addDays(asOf, 14), amount: 20_000_000n, state: 'confirmed', salary: true, settled: 0n, incomeKind: 'earned' },
      { id: 'rent', kind: 'payment', date: addDays(asOf, 9), amount: 7_000_000n, state: 'confirmed', categoryId: 'housing', accountId: 'bank', required: true, settled: 0n },
      { id: 'aid', kind: 'income', date: null, amount: 3_000_000n, state: 'planned', incomeKind: 'gift', settled: 0n }],
    funds: [{ id: 'emergency', name: 'Финансовая подушка', kind: 'emergency' }, { id: 'travel', name: 'Поездка в горы', kind: 'custom' }],
    reserves: [{ id: 'emergency', accountId: 'savings', amount: 14_000_000n, activatedOn: asOf, target: 'fund', targetId: 'emergency' },
      { id: 'travel', accountId: 'savings', amount: 6_500_000n, activatedOn: asOf, target: 'fund', targetId: 'travel' }],
    goals: [{ id: 'travel', fundId: 'travel', target: 30_000_000n, targetDate: '2027-06-01', monthlyAnchor: '2027-01-01' }],
  };
}
export function validatePortable(data: FinancialSnapshot) { restoreSnapshot(exportSnapshot(data)); }
export const calculatedBalance = (data: FinancialSnapshot) => accounting(data.ledger, data.asOf, data.reserves);

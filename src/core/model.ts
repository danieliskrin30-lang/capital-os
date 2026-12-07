import type { LocalDate, Period } from './dates.js';
import type { Money } from './money.js';

export const incomeKinds = ['earned', 'parental_support', 'gift', 'other_external'] as const;
export type IncomeKind = typeof incomeKinds[number];
export interface Account { id: string; name: string; openedOn: LocalDate; liquid: boolean; kind?: 'bank' | 'cash' | 'savings'; archived?: boolean }
export interface Liability { id: string; name: string; openedOn: LocalDate }
export interface Category { id: string; name: string; direction: 'expense' | 'income'; parentId?: string; archived?: boolean }
export interface IncomeSource { id: string; name: string; kind: IncomeKind }
export interface Allocation { date: LocalDate; amount: Money }
export interface OperationBase { date: LocalDate; amount: Money; note?: string }
export type Operation = OperationBase & (
  | { kind: 'opening'; accountId: string }
  | { kind: 'adjustment'; accountId: string; reason: string }
  | { kind: 'income'; accountId: string; incomeKind: IncomeKind; sourceId?: string; categoryId?: string }
  | { kind: 'expense'; accountId: string; categoryId: string; essential?: boolean; oneOff?: boolean;
      scheduledEventId?: string; allocations?: readonly Allocation[]; coverageDays?: number; payee?: string }
  | { kind: 'transfer'; accountId: string; toAccountId: string }
  | { kind: 'refund'; accountId: string; originalId: string }
  | { kind: 'borrow' | 'repay'; accountId: string; liabilityId: string }
  | { kind: 'opening_debt'; liabilityId: string }
);
export interface Posting { target: 'account' | 'liability'; targetId: string; amount: Money }
export interface Revision { version: number; recordedAt: string; operation: Operation; void: boolean }
export interface Transaction { id: string; revisions: readonly Revision[] }
export interface Receipt { key: string; fingerprint: string; resultVersion: number; transactionId: string }
export interface Ledger {
  accounts: readonly Account[];
  categories: readonly Category[];
  liabilities: readonly Liability[];
  incomeSources: readonly IncomeSource[];
  transactions: readonly Transaction[];
  receipts: readonly Receipt[];
  version: number;
}
export interface Reserve {
  id: string;
  accountId: string;
  amount: Money;
  activatedOn: LocalDate;
  releasedOn?: LocalDate;
  target: 'fund' | 'event';
  targetId: string;
}
export interface Fund { id: string; name: string; kind: 'emergency' | 'gifts' | 'education' | 'business' | 'custom' }
export interface Goal { id: string; fundId: string; target: Money; targetDate?: LocalDate; monthlyAnchor?: LocalDate }
export interface Contribution { id: string; goalId: string; accountId: string; date: LocalDate; amount: Money; state: 'planned' | 'posted' | 'cancelled' }
export interface RegularExpensePlan { categoryId: string; amountPerDay: Money; start: LocalDate; end?: LocalDate }
export interface HistoryCoverage { categoryId: string; period: Period }
export interface Budget { id: string; categoryId?: string; cadence: 'day' | 'week' | 'month'; start: LocalDate; end?: LocalDate; limit: Money; carry: boolean }
export interface FinancialEvent {
  id: string;
  kind: 'income' | 'payment' | 'reminder';
  date: LocalDate | null;
  amount: Money;
  state: 'planned' | 'confirmed' | 'cancelled';
  salary?: boolean;
  required?: boolean;
  incomeKind?: IncomeKind;
  categoryId?: string;
  accountId?: string;
  settled: Money;
  occurrenceKey?: string;
  title?: string;
}
export interface SettlementLink { eventId: string; transactionId: string; amount: Money }

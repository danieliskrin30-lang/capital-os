import { execute, parseKzt } from '../src/index.js';
import type { FinancialSnapshot, Ledger, Operation } from '../src/index.js';

export const k = (amount: number | string) => parseKzt(String(amount));
export const jan = '2026-01-01';
export const recordedAt = '2026-01-01T12:00:00Z';
export const window = { start: jan, end: '2026-02-01' };
export function empty(): Ledger {
  return {
    accounts: [
      { id: 'bank', name: 'Банк', openedOn: jan, liquid: true },
      { id: 'cash', name: 'Наличные', openedOn: '2025-01-01', liquid: true },
    ],
    categories: [
      { id: 'food', name: 'Питание', direction: 'expense' },
      { id: 'rent', name: 'Аренда', direction: 'expense' },
    ],
    liabilities: [{ id: 'loan', name: 'Заём', openedOn: '2025-01-01' }],
    incomeSources: [{ id: 'salary', name: 'Работа', kind: 'earned' }],
    transactions: [], receipts: [], version: 0,
  };
}

export function post(ledger: Ledger, id: string, operation: Operation) {
  return execute(ledger, { action: 'create', key: id, recordedAt, id, operation }).ledger;
}

export function opening(amount = 20_000): Ledger {
  return post(empty(), 'opening', { kind: 'opening', amount: k(amount), date: jan, accountId: 'bank' });
}

export function snapshot(ledger = opening()): FinancialSnapshot {
  return { asOf: jan, ledger, budgets: [], expensePlans: [], historyCoverage: [], events: [], settlements: [],
    reserves: [], goals: [], funds: [], contributions: [] };
}

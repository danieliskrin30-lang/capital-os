import { expect, it } from 'vitest';
import { addDays, analytics, budgetReports, cashFlowSeries, comparePeriods, detectAnomaly, recurringCandidates } from '../src/index.js';
import type { Budget } from '../src/index.js';
import { jan, k, opening, post, window } from './fixtures.js';

it('separates external income sources and exposes earned-share evidence', () => {
  let ledger = opening();
  for (const [incomeKind, amount] of [['earned', 200_000], ['parental_support', 70_000], ['gift', 20_000], ['other_external', 10_000]] as const) {
    ledger = post(ledger, incomeKind, { kind: 'income', incomeKind, amount: k(amount), accountId: 'bank', date: jan });
  }
  const result = analytics(ledger, window, { coveredFrom: jan });
  expect(result.income).toEqual({ earned: k(200_000), parental_support: k(70_000), gift: k(20_000), other_external: k(10_000) });
  expect(result.earnedShare).toEqual({ numerator: k(200_000), denominator: k(300_000) });
  expect(result.earnedEssentialCoverage).toBeUndefined();
  expect(result.averageDay).toEqual({ numerator: 0n, denominator: 31n });
  expect(result.averageMonth).toEqual({ numerator: 0n, denominator: 1n });
});

it('splits a multi-day purchase across calendar months without moving cash', () => {
  const ledger = post(opening(), 'shop', { kind: 'expense', amount: k(9_000), date: '2026-01-31',
    accountId: 'bank', categoryId: 'food', coverageDays: 3 });
  const january = analytics(ledger, window);
  const february = analytics(ledger, { start: '2026-02-01', end: '2026-03-01' });
  expect(january).toMatchObject({ cashActual: k(9_000), consumptionActual: k(3_000) });
  expect(february).toMatchObject({ cashActual: 0n, consumptionActual: k(6_000) });
});

it('reduces future cost allocations on refund and retains cash movement dates', () => {
  const ledger = post(opening(), 'annual', { kind: 'expense', amount: k(12_000), date: jan, accountId: 'bank',
    categoryId: 'food', allocations: [{ date: jan, amount: k(4_000) }, { date: '2026-02-01', amount: k(4_000) },
      { date: '2026-03-01', amount: k(4_000) }] });
  const refund = post(ledger, 'refund', { kind: 'refund', amount: k(5_000), date: '2026-02-10', accountId: 'bank', originalId: 'annual' });
  const february = analytics(refund, { start: '2026-02-01', end: '2026-03-01' });
  const march = analytics(refund, { start: '2026-03-01', end: '2026-04-01' });
  expect(february).toMatchObject({ cashActual: -k(5_000), consumptionActual: k(3_000) });
  expect(march.consumptionActual).toBe(0n);
});

it('computes elapsed comparisons and reports a category contribution', () => {
  const older = post(opening(), 'one', { kind: 'expense', amount: k(1000), date: jan, accountId: 'bank', categoryId: 'food' });
  const ledger = post(older, 'two', { kind: 'expense', amount: k(2500), date: '2026-02-01', accountId: 'bank', categoryId: 'food' });
  expect(comparePeriods(ledger, { start: '2026-02-01', end: '2026-03-01' }, window,
    { coveredFrom: jan, asOf: '2026-02-10', mode: 'elapsed' })).toMatchObject({
    change: k(1_500), increases: [{ categoryId: 'food', change: k(1_500) }],
  });
  expect(comparePeriods(ledger, { start: '2026-02-01', end: '2026-03-01' }, window,
    { coveredFrom: jan, asOf: '2026-02-10', mode: 'full' })).toBeUndefined();
});

it('uses the MAD threshold, excludes one-off history and abstains with too few observations', () => {
  let ledger = opening();
  for (let index = 0; index < 8; index += 1) {
    ledger = post(ledger, String(index), { kind: 'expense', amount: k(100), date: addDays(jan, index), accountId: 'bank', categoryId: 'food' });
  }
  ledger = post(ledger, 'excluded', { kind: 'expense', amount: k(50_000), date: '2026-01-09', accountId: 'bank', categoryId: 'food', oneOff: true });
  ledger = post(ledger, 'candidate', { kind: 'expense', amount: k(201), date: '2026-01-10', accountId: 'bank', categoryId: 'food' });
  const floorByCategory = new Map([['food', k(100)]]);
  expect(detectAnomaly(ledger, 'candidate', { floorByCategory })).toMatchObject({ unusual: true, observations: 8 });
  expect(detectAnomaly(ledger, 'candidate', { floorByCategory, minimum: 9 })).toBeUndefined();
});

it('reports stockpile context and keeps cash separate from planned consumption', () => {
  const ledger = post(opening(), 'bulk', { kind: 'expense', amount: k(6_000), date: jan,
    accountId: 'bank', categoryId: 'food', coverageDays: 2 });
  const budgets: Budget[] = [
    { id: 'day', cadence: 'day', categoryId: 'food', start: jan, limit: k(2000), carry: false },
    { id: 'week', cadence: 'week', categoryId: 'food', start: jan, limit: k(7000), carry: false },
  ];
  const reports = budgetReports(ledger, budgets, jan, { start: jan, end: '2026-01-03' });
  expect(reports.find(row => row.budget.id === 'day')).toMatchObject({
    cashActual: k(6_000), planningActual: k(3_000), contextual: true, hardWarning: false,
  });
  expect(() => budgetReports(ledger, [...budgets, { ...budgets[0]!, id: 'other' }], jan, window)).toThrow(/Overlapping/);
});

it('carries closed unused budget amounts and supports a zero limit', () => {
  const budgets: Budget[] = [
    { id: 'daily', cadence: 'day', start: jan, limit: k(100), carry: true },
    { id: 'zero', cadence: 'day', categoryId: 'food', start: jan, limit: 0n, carry: false },
  ];
  const ledger = post(opening(), 'expense', { kind: 'expense', amount: k(20), date: jan, accountId: 'bank', categoryId: 'food' });
  const rows = budgetReports(ledger, budgets, '2026-01-02', { start: jan, end: '2026-01-03' });
  expect(rows.find(row => row.budget.id === 'daily' && row.range.start !== jan)).toMatchObject({ carryIn: k(80), effectiveLimit: k(180) });
  expect(rows.find(row => row.budget.id === 'zero')).toMatchObject({ exceeded: true, utilization: undefined });
});

it('returns recurring payment evidence with stable anchors rather than creating schedule entries', () => {
  let ledger = opening();
  for (const [id, date, amount] of [['first', '2026-01-31', 4000], ['second', '2026-02-28', 4200], ['third', '2026-03-31', 3900]] as const) {
    ledger = post(ledger, id, { kind: 'expense', date, amount: k(amount), accountId: 'bank', categoryId: 'rent', payee: '  Интернет  ' });
  }
  expect(recurringCandidates(ledger, { start: jan, end: '2026-04-01' })).toMatchObject([
    { categoryId: 'rent', payee: 'интернет', anchor: '2026-01-31', evidence: [{ id: 'first' }, { id: 'second' }, { id: 'third' }] },
  ]);
  expect(recurringCandidates(ledger, window)).toEqual([]);
});

it('derives graph points from the same cash flow as the report, including refunds', () => {
  let ledger = post(opening(), 'purchase', { kind: 'expense', date: jan, amount: k(3000), accountId: 'bank', categoryId: 'food', coverageDays: 3 });
  ledger = post(ledger,'refund',{ kind:'refund', originalId:'purchase', date:'2026-01-02', amount:k(500), accountId:'bank' });
  expect(cashFlowSeries(ledger, window, '2026-01-02', 'month')).toEqual([{ day:jan, income:0n, expense:analytics(ledger,window).cashActual }]);
});

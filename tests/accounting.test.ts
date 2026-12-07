import { describe, expect, it } from 'vitest';
import { accounting, almatyDate, checkNewReserve, date, distribute, execute, fromWire,
  MAX_MONEY, monthlyDate, parseKzt, quickExpense, reconcile, round } from '../src/index.js';
import type { Operation, Reserve } from '../src/index.js';
import { empty, jan, k, opening, post, recordedAt } from './fixtures.js';

describe('Money and dates', () => {
  it('parses KZT exactly and validates the PostgreSQL bigint range', () => {
    expect(parseKzt('1 023,07')).toBe(102307n);
    expect(() => parseKzt('−3')).toThrow();
    expect(() => parseKzt('12 34')).toThrow();
    expect(() => parseKzt('1e3')).toThrow();
    expect(() => parseKzt('10,001')).toThrow();
    expect(fromWire(MAX_MONEY.toString())).toBe(MAX_MONEY);
    expect(() => fromWire((MAX_MONEY + 1n).toString())).toThrow();
    expect(() => fromWire('01')).toThrow();
  });

  it('rounds ties away from zero and distributes exactly', () => {
    expect(round(1n, 2n)).toBe(1n);
    expect(round(-1n, 2n)).toBe(-1n);
    expect(round(-1n, 3n)).toBe(0n);
    expect(distribute(100n, 3)).toEqual([34n, 33n, 33n]);
    expect(() => distribute(1n, 0)).toThrow();
  });

  it('uses calendar month anchors and Almaty midnight', () => {
    expect(monthlyDate('2024-01-31', 1)).toBe('2024-02-29');
    expect(monthlyDate('2026-01-31', 2)).toBe('2026-03-31');
    expect(almatyDate(new Date('2026-01-01T18:59:59Z'))).toBe(jan);
    expect(almatyDate(new Date('2026-01-01T19:00:00Z'))).toBe('2026-01-02');
    expect(() => date('2026-02-29')).toThrow();
  });
});

describe('Accounting', () => {
  it('keeps transfers neutral for arbitrary synthetic amounts', () => {
    for (let index = 1; index <= 50; index += 1) {
      const amount = k(index * 813);
      const ledger = post(opening(), 'transfer', { kind: 'transfer', accountId: 'bank', toAccountId: 'cash', amount, date: jan });
      const result = accounting(ledger, jan);
      expect(result.actual).toBe(k(20_000));
      expect(result.accounts.get('cash')).toBe(amount);
    }
  });

  it('creates, replays, edits and voids while preserving versions', () => {
    const op: Operation = { kind: 'expense', date: jan, accountId: 'bank', categoryId: 'food', amount: k(500) };
    const command = { action: 'create', key: 'key', id: 'purchase', recordedAt, operation: op } as const;
    const initial = execute(opening(), command);
    expect(execute(initial.ledger, { ...command, recordedAt: '2026-01-02T00:00:00Z' })).toMatchObject({ version: 1, replayed: true });
    expect(() => execute(initial.ledger, { ...command, operation: { ...op, amount: k(501) } })).toThrow(/reused/);
    expect(() => execute(initial.ledger, { ...command, action: 'edit', key: 'stale', expectedVersion: 0 })).toThrow(/conflict/);
    const amended = execute(initial.ledger, { ...command, action: 'edit', key: 'edit', expectedVersion: 1, operation: { ...op, amount: k(450) } });
    const removed = execute(amended.ledger, { action: 'void', id: 'purchase', key: 'void', expectedVersion: 2, recordedAt });
    expect(accounting(amended.ledger, jan).actual).toBe(k(19_550));
    expect(accounting(removed.ledger, jan).actual).toBe(k(20_000));
    expect(removed.ledger.transactions.at(-1)?.revisions).toHaveLength(3);
  });

  it('rejects over-refunds and deletion of a refunded purchase', () => {
    const purchase = post(opening(), 'purchase', { kind: 'expense', date: jan, accountId: 'bank', categoryId: 'food', amount: k(500) });
    const refund: Operation = { kind: 'refund', date: jan, accountId: 'bank', originalId: 'purchase', amount: k(200) };
    const partial = post(purchase, 'refund', refund);
    expect(accounting(partial, jan).actual).toBe(k(19_700));
    expect(() => post(partial, 'too-much', { ...refund, amount: k(301) })).toThrow(/exceed/);
    expect(() => execute(partial, { action: 'void', id: 'purchase', key: 'void', expectedVersion: 1, recordedAt })).toThrow(/original/);
  });

  it('keeps debt principal out of net worth change and rejects excess repayments', () => {
    const borrowed = post(opening(), 'borrow', { kind: 'borrow', date: jan, accountId: 'bank', liabilityId: 'loan', amount: k(1000) });
    expect(accounting(borrowed, jan)).toMatchObject({ actual: k(21_000), netWorth: k(20_000) });
    const repay: Operation = { kind: 'repay', date: jan, accountId: 'bank', liabilityId: 'loan', amount: k(250) };
    expect(accounting(post(borrowed, 'repay', repay), jan).netWorth).toBe(k(20_000));
    expect(() => post(borrowed, 'repay', { ...repay, amount: k(1001) })).toThrow(/debt/);
  });

  it('separates reserve coverage and spendable funds', () => {
    const reserve: Reserve = { id: 'r', accountId: 'bank', amount: k(12_000), activatedOn: jan, target: 'fund', targetId: 'f' };
    expect(checkNewReserve(opening(), jan, [], reserve)).toMatchObject({ reserved: k(12_000), backed: k(12_000), free: k(8_000) });
    expect(() => checkNewReserve(opening(), jan, [reserve], { ...reserve, id: 'extra' })).toThrow(/exceeds/);
    const spent = post(opening(), 'expense', { kind: 'expense', date: jan, accountId: 'bank', categoryId: 'food', amount: k(10_000) });
    expect(accounting(spent, jan, [reserve])).toMatchObject({ reserved: k(12_000), backed: k(10_000), unbacked: k(2_000), free: -k(2_000) });
  });

  it('calculates reconciliation and marks ambiguous quick entry', () => {
    expect(reconcile(opening(), 'bank', jan, k(19_999)).difference).toBe(-100n);
    const dictionary = new Map([['продукты', ['food']]]);
    expect(quickExpense('Продукты 4090', dictionary, 'bank')).toMatchObject({ amount: k(4090), needsReview: false });
    expect(quickExpense('Продукты 40 90', dictionary, 'bank')).toEqual({ needsReview: true });
    expect(quickExpense('Продукты 2 шт 4090', dictionary)).toEqual({ needsReview: true });
    expect(() => post(empty(), 'invalid', { kind: 'expense', accountId: 'absent', date: jan, categoryId: 'food', amount: 1n })).toThrow();
  });
});

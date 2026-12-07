import { expect, it } from 'vitest';
import { accounting, execute, exportJournal, exportSnapshot, previewCsv, restoreSnapshot } from '../src/index.js';
import { jan, k, opening, post, recordedAt, snapshot } from './fixtures.js';

it('round-trips exact financial history without replay credentials', () => {
  const ledger = post(opening(), 'sale', { kind: 'income', incomeKind: 'gift', date: jan, amount: 102341n, accountId: 'bank' });
  const voided = execute(ledger, { action: 'void', id: 'sale', key: 'delete', expectedVersion: 1, recordedAt }).ledger;
  const input = snapshot(voided);
  const wire = exportSnapshot(input);
  const restored = restoreSnapshot(wire);
  expect(restored.ledger.transactions).toEqual(input.ledger.transactions);
  expect(restored.ledger.receipts).toEqual([]);
  expect(accounting(restored.ledger, jan).actual).toBe(k(20_000));
  expect(wire).toContain('"amount":"102341"');
  expect(wire).not.toContain('"receipts"');
});

it('rejects unknown formats and invalid links without mutating current state', () => {
  const source = exportSnapshot(snapshot());
  expect(() => restoreSnapshot(source.replace('"formatVersion":1', '"formatVersion":9'))).toThrow(/Unsupported/);
  expect(() => restoreSnapshot(source.replace('"accountId":"bank"', '"accountId":"unknown"'))).toThrow(/unavailable/);
  const data = JSON.parse(source);
  data.snapshot.ledger.accounts[0].liquid = 'false';
  expect(() => restoreSnapshot(JSON.stringify(data))).toThrow(/liquid/);
  expect(restoreSnapshot(source).ledger.transactions).toHaveLength(1);
});

it('validates nested allocations and forecast settings in portable round-trip', () => {
  const ledger = post(opening(), 'buy', { kind: 'expense', date: jan, amount: 301n, categoryId: 'food', accountId: 'bank',
    allocations: [{ date: jan, amount: 100n }, { date: '2026-02-01', amount: 201n }] });
  const value = { ...snapshot(ledger), expensePlans: [{ categoryId: 'food', start: jan, amountPerDay: k(3000) }] };
  expect(restoreSnapshot(exportSnapshot(value)).expensePlans).toEqual(value.expensePlans);
  expect(() => restoreSnapshot(exportSnapshot(value).replace('"amount":"201"', '"amount":"202"'))).toThrow(/Allocation/);
});

it('previews CSV candidates without recording anything and escapes formulas on export', () => {
  const ledger = post(opening(), 'buy', { kind: 'expense', date: jan, amount: k(10), categoryId: 'food',
    accountId: 'bank', note: '=1+1' });
  const header = 'date,direction,amount_kzt,account_id,description\r\n';
  const preview = previewCsv(header + '2026-01-01,expense,10,bank,=1+1\r\n' +
    '2026-01-01,expense,"3,75",bank,"Product, note"\r\n' +
    '2026-02-29,expense,10,bank,invalid\r\n', ledger);
  expect(preview).toMatchObject([
    { status: 'review', duplicate: true },
    { status: 'review', duplicate: false, amount: 375n },
    { status: 'invalid' },
  ]);
  expect(ledger.transactions).toHaveLength(2);
  expect(exportJournal(ledger)).toContain('"\'=1+1"');
  expect(() => previewCsv(header + '2026-01-01,income,10,bank,"open', ledger)).toThrow(/Unclosed/);
});

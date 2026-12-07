import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { accounting, current, exportSnapshot } from '../src/index.js';
import { decryptBackup, encryptBackup } from '../src/local/backup.js';
import { commitCsv, createAccount, empty, post, reconcileAccount, synthetic } from '../src/local/data.js';
import { repository } from '../src/local/store.js';

const day = '2026-12-07';
const bank = { id: 'bank', name: 'Карта', openedOn: day, liquid: true };
const funded = () => createAccount(empty(day), bank, 2_000_000n);

it('separates IndexedDB workspaces and persists the ledger exactly', async () => {
  const factory = new IDBFactory();
  const personal = repository('personal', factory);
  const demo = repository('demo', factory);
  const start = await personal.read();
  expect(start.data.ledger.transactions).toHaveLength(0);
  expect((await demo.read()).data.ledger.transactions.length).toBeGreaterThan(0);
  await personal.update(current => ({ ...current, name: 'Профиль', data: funded() }), start.version);
  expect((await repository('personal', factory).read()).name).toBe('Профиль');
  expect((await demo.read()).name).toBe('');
  expect(accounting((await personal.read()).data.ledger, day).actual).toBe(2_000_000n);
});

it('rejects concurrent stale edits and rolls back failing commands', async () => {
  const store = repository('personal', new IDBFactory());
  const initial = await store.read();
  const results = await Promise.allSettled(['first', 'second'].map(name => store.update(current => ({ ...current, name }), initial.version)));
  expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1);
  const after = await store.read();
  await expect(store.update(() => { throw new Error('failed'); }, after.version)).rejects.toThrow('failed');
  expect(await store.read()).toEqual(after);
});

it('writes one reconciliation correction and a zero difference makes no change', () => {
  const updated = reconcileAccount(funded(), bank.id, day, 2_300_000n);
  expect(accounting(updated.ledger, day).actual).toBe(2_300_000n);
  expect(current(updated.ledger.transactions.at(-1)!).operation.kind).toBe('adjustment');
  expect(reconcileAccount(updated, bank.id, day, 2_300_000n)).toBe(updated);
});

it('applies explicitly classified CSV rows as one immutable update and replays re-import', () => {
  const source = 'date,direction,amount_kzt,account_id,description\n2026-12-07,expense,1000,bank,Продукты\n2026-12-07,income,3000,bank,Подарок';
  const choices = [{ row: 1, classification: 'food' }, { row: 2, classification: 'gift' }];
  const input = funded();
  const result = commitCsv(input, source, choices);
  expect(accounting(result.ledger, day).actual).toBe(2_200_000n);
  expect(commitCsv(result, source, choices).ledger.transactions).toHaveLength(3);
  expect(() => commitCsv(input, source, [...choices, { row: 99, classification: 'gift' }])).toThrow();
  expect(input.ledger.transactions).toHaveLength(1);
});

it('encrypts and restores full history and rejects an incorrect password', async () => {
  const data = post(funded(), { kind:'expense', date:day, accountId:bank.id, categoryId:'food', amount:501n, note:'private-data' });
  const encrypted = await encryptBackup(data,'test-password-only');
  expect(encrypted).not.toContain('private-data');
  expect(exportSnapshot(await decryptBackup(encrypted,'test-password-only'))).toBe(exportSnapshot(data));
  await expect(decryptBackup(encrypted,'incorrect-password')).rejects.toThrow(/Пароль/);
});

it('exports the isolated demo with valid event and fund associations', () => {
  expect(() => exportSnapshot(synthetic())).not.toThrow();
});

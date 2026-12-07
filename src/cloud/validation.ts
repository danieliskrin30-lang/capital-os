import { exportSnapshot, restoreSnapshot, validateLedger } from '../index.js';
import type { FinancialSnapshot, Ledger, Revision } from '../index.js';

export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key,item: unknown) => {
    if (typeof item === 'bigint') return item.toString();
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
  });
}

function preserve<T extends { id: string }>(before: readonly T[], after: readonly T[], valid: (old: T,current: T) => boolean) {
  const index = new Map(after.map(item => [item.id,item]));
  if (before.some(item => { const next = index.get(item.id); return !next || !valid(item,next); })) {
    throw new Error('history_conflict');
  }
}

function appendOnly(before: Ledger, after: Ledger) {
  if (after.version < before.version) throw new Error('history_conflict');
  preserve(before.accounts,after.accounts,(old,current) => old.openedOn === current.openedOn);
  preserve(before.categories,after.categories,(old,current) => old.direction === current.direction);
  preserve(before.liabilities,after.liabilities,(old,current) => old.openedOn === current.openedOn);
  preserve(before.incomeSources,after.incomeSources,(old,current) => old.kind === current.kind);
  const previous = new Map(before.transactions.map(item => [item.id,item]));
  preserve(before.transactions,after.transactions,(old,current) =>
    old.revisions.length <= current.revisions.length &&
    old.revisions.every((revision,index) => stableJson(revision) === stableJson(current.revisions[index])));
  let added = 0;
  for (const transaction of after.transactions) {
    let prior: Revision | undefined;
    const known = previous.get(transaction.id)?.revisions.length ?? 0;
    for (const [index, revision] of transaction.revisions.entries()) {
      if (index >= known) {
        added += 1;
        if (prior?.void || (revision.void && (!prior || stableJson(prior.operation) !== stableJson(revision.operation)))) throw new Error('history_conflict');
      }
      prior = revision;
    }
  }
  if (after.version - before.version !== added) throw new Error('history_conflict');
}

/** Validates a tenant's submitted document and preserves its previously confirmed financial journal. */
export function validateTransition(input: unknown, previousDocument: unknown, mode: 'update' | 'import' | 'restore') {
  const after = restoreSnapshot(JSON.stringify(input));
  validateLedger(after.ledger);
  const before: FinancialSnapshot | undefined = previousDocument == null ? undefined : restoreSnapshot(JSON.stringify(previousDocument));
  if (mode === 'import' && before) throw new Error('cloud_not_empty');
  if (mode === 'restore' && !before) throw new Error('cloud_empty');
  if (mode === 'update') {
    const empty: Ledger = { version: 0, accounts: [], categories: [], liabilities: [], incomeSources: [], transactions: [], receipts: [] };
    appendOnly(before?.ledger ?? empty,after.ledger);
    const previouslySettled = new Set(before?.settlements.map(item => item.transactionId));
    if (before?.ledger.transactions.some(item => {
      if (!previouslySettled.has(item.id)) return false;
      return after.ledger.transactions.find(next => next.id === item.id)?.revisions.length !== item.revisions.length;
    })) throw new Error('history_conflict');
    if (before?.settlements.some(item => !after.settlements.some(next => stableJson(next) === stableJson(item)))) throw new Error('history_conflict');
  }
  return JSON.parse(exportSnapshot(after)) as unknown;
}

import { compare, date } from './dates.js';
import type { LocalDate } from './dates.js';
import { fail, max, min, positive, parseKzt, storedMoney, sum } from './money.js';
import type { Money } from './money.js';
import { incomeKinds } from './model.js';
import type { Ledger, Operation, Posting, Reserve, Revision, Transaction } from './model.js';

export function current(transaction: Transaction): Revision {
  return transaction.revisions.at(-1) ?? fail('Transaction has no history', 'invariant_violation');
}

export function active(ledger: Ledger, through?: LocalDate) {
  return ledger.transactions.flatMap(transaction => {
    const revision = current(transaction);
    return revision.void || (through && revision.operation.date > through)
      ? [] : [{ id: transaction.id, operation: revision.operation }];
  });
}

export function postings(operation: Operation): Posting[] {
  const { amount } = operation;
  switch (operation.kind) {
    case 'opening_debt':
      return [{ target: 'liability', targetId: operation.liabilityId, amount }];
    case 'transfer':
      return [
        { target: 'account', targetId: operation.accountId, amount: -amount },
        { target: 'account', targetId: operation.toAccountId, amount },
      ];
    case 'borrow':
    case 'repay': {
      const delta = operation.kind === 'borrow' ? amount : -amount;
      return [
        { target: 'account', targetId: operation.accountId, amount: delta },
        { target: 'liability', targetId: operation.liabilityId, amount: delta },
      ];
    }
    default:
      return [{ target: 'account', targetId: operation.accountId, amount: operation.kind === 'expense' ? -amount : amount }];
  }
}

function validateOperation(ledger: Ledger, operation: Operation, historical = false): void {
  date(operation.date);
  if (operation.kind === 'opening' || operation.kind === 'adjustment') {
    if (storedMoney(operation.amount) === 0n) fail('Zero movement');
    if (operation.kind === 'adjustment' && !operation.reason?.trim()) fail('Adjustment requires a reason');
  } else positive(operation.amount);

  for (const posting of postings(operation)) {
    const target = posting.target === 'account'
      ? ledger.accounts.find(account => account.id === posting.targetId)
      : ledger.liabilities.find(liability => liability.id === posting.targetId);
    if (!target || operation.date < target.openedOn || (!historical && 'archived' in target && target.archived)) {
      fail('Posting target is unavailable');
    }
    if ((operation.kind === 'opening' || operation.kind === 'opening_debt') && operation.date !== target.openedOn) {
      fail('Opening movement must use the opening date');
    }
  }
  if (operation.kind === 'transfer' && operation.accountId === operation.toAccountId) fail('Transfer requires two accounts');

  if (operation.kind === 'income' || operation.kind === 'expense') {
    if (operation.categoryId !== undefined) {
      const category = ledger.categories.find(item => item.id === operation.categoryId);
      if (!category || category.direction !== operation.kind || (!historical && category.archived)) fail('Category is unavailable');
    }
  }
  if (operation.kind === 'income') {
    if (!incomeKinds.includes(operation.incomeKind)) fail('Income classification required');
    if (operation.sourceId && !ledger.incomeSources.some(source => source.id === operation.sourceId && source.kind === operation.incomeKind)) {
      fail('Income source does not match classification');
    }
  }
  if (operation.kind === 'expense') {
    if (operation.coverageDays !== undefined && (!Number.isSafeInteger(operation.coverageDays) || operation.coverageDays < 1 || operation.coverageDays > 3660)) fail('Invalid coverage');
    if (operation.allocations) {
      for (const allocation of operation.allocations) {
        positive(allocation.amount);
        if (date(allocation.date) < operation.date) fail('Allocation precedes purchase');
      }
      if (sum(operation.allocations.map(part => part.amount)) !== operation.amount) fail('Allocation must match purchase amount');
    }
  }
}

export function validateLedger(ledger: Ledger): void {
  if (!Number.isSafeInteger(ledger.version) || ledger.version < 0) fail('Invalid ledger version');
  for (const items of [ledger.accounts, ledger.categories, ledger.liabilities, ledger.incomeSources, ledger.transactions]) {
    if (new Set(items.map(item => item.id)).size !== items.length || items.some(item => !item.id.trim())) fail('Duplicate or empty identifier');
  }
  for (const target of [...ledger.accounts, ...ledger.liabilities]) date(target.openedOn);
  for (const account of ledger.accounts) {
    if (account.kind !== undefined && !['bank', 'cash', 'savings'].includes(account.kind)) fail('Unknown account type');
  }
  for (const category of ledger.categories) {
    if (category.direction !== 'income' && category.direction !== 'expense') fail('Unknown category direction');
    if (category.parentId && !ledger.categories.some(parent =>
      parent.id === category.parentId && parent.id !== category.id && !parent.parentId && parent.direction === category.direction)) fail('Invalid category parent');
  }
  for (const source of ledger.incomeSources) if (!incomeKinds.includes(source.kind)) fail('Invalid source classification');
  for (const transaction of ledger.transactions) {
    current(transaction);
    for (const [index, revision] of transaction.revisions.entries()) {
      if (revision.version !== index + 1 || !Number.isFinite(Date.parse(revision.recordedAt))) fail('Invalid revision history');
      validateOperation(ledger, revision.operation, true);
    }
  }
  const receiptKeys = new Set<string>();
  for (const receipt of ledger.receipts) {
    const transaction = ledger.transactions.find(row => row.id === receipt.transactionId);
    if (!receipt.key || receiptKeys.has(receipt.key) || !receipt.fingerprint ||
      !transaction?.revisions.some(row => row.version === receipt.resultVersion)) fail('Invalid command receipt');
    receiptKeys.add(receipt.key);
  }
  validateCurrent(ledger);
}

function validateCurrent(ledger: Ledger): void {
  const rows = active(ledger).sort((first, second) => compare(first.operation.date, second.operation.date) || compare(first.id, second.id));
  const operations = new Map(rows.map(row => [row.id, row.operation]));
  const returned = new Map<string, Money>();
  const openings = new Set<string>();
  const debtMovements = new Map<string, Map<LocalDate, Money>>();
  for (const { operation } of rows) {
    if (operation.kind === 'opening' || operation.kind === 'opening_debt') {
      const key = operation.kind === 'opening' ? 'account:' + operation.accountId : 'debt:' + operation.liabilityId;
      if (openings.has(key)) fail('Duplicate opening balance', 'invariant_violation');
      openings.add(key);
    }
    if (operation.kind === 'refund') {
      const original = operations.get(operation.originalId);
      if (!original || original.kind !== 'expense' || original.date > operation.date) fail('Invalid original purchase', 'invariant_violation');
      const total = (returned.get(operation.originalId) ?? 0n) + operation.amount;
      if (total > original.amount) fail('Refunds exceed purchase', 'invariant_violation');
      returned.set(operation.originalId, total);
    }
    if (operation.kind === 'borrow' || operation.kind === 'repay' || operation.kind === 'opening_debt') {
      const movement = operation.kind === 'repay' ? -operation.amount : operation.amount;
      const days = debtMovements.get(operation.liabilityId) ?? new Map<LocalDate, Money>();
      days.set(operation.date, (days.get(operation.date) ?? 0n) + movement);
      debtMovements.set(operation.liabilityId, days);
    }
  }
  for (const days of debtMovements.values()) {
    let balance = 0n;
    for (const movement of days.values()) {
      balance += movement;
      if (balance < 0n) fail('Repayment exceeds debt', 'invariant_violation');
    }
  }
}

export type LedgerCommand = {
  id: string;
  key: string;
  recordedAt: string;
} & (
  | { action: 'create'; operation: Operation }
  | { action: 'edit'; expectedVersion: number; operation: Operation }
  | { action: 'void'; expectedVersion: number }
);

function fingerprint(command: LedgerCommand): string {
  const canonical = (value: unknown): unknown => {
    if (typeof value === 'bigint') return { minor: value.toString() };
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, item]) => [key, canonical(item)]));
    }
    return value;
  };
  const { recordedAt: _clock, key: _key, ...payload } = command;
  return JSON.stringify(canonical(payload));
}

export function execute(ledger: Ledger, command: LedgerCommand) {
  if (!command.key.trim() || !command.id.trim() || !Number.isFinite(Date.parse(command.recordedAt))) fail('Invalid command metadata');
  const signature = fingerprint(command);
  const previous = ledger.receipts.find(item => item.key === command.key);
  if (previous) {
    if (previous.fingerprint !== signature) fail('Command key reused for different input', 'conflict');
    return { ledger, version: previous.resultVersion, replayed: true };
  }

  const existing = ledger.transactions.find(item => item.id === command.id);
  if (command.action === 'create') {
    if (existing) fail('Transaction already exists', 'conflict');
  } else if (!existing || current(existing).version !== command.expectedVersion || current(existing).void) {
    fail('Transaction version conflict', 'conflict');
  }

  const before = existing && current(existing);
  if (before?.operation.kind === 'expense' && before.operation.scheduledEventId) {
    fail('Linked expenses require a coordinated settlement command', 'conflict');
  }
  const operation = command.action === 'void' ? current(existing!).operation : command.operation;
  if (command.action !== 'void') validateOperation(ledger, operation);
  const version = (before?.version ?? 0) + 1;
  const revision: Revision = { version, recordedAt: command.recordedAt, operation: structuredClone(operation), void: command.action === 'void' };
  const changed = { id: command.id, revisions: [...(existing?.revisions ?? []), revision] };
  const transactions = existing
    ? ledger.transactions.map(item => item.id === existing.id ? changed : item)
    : [...ledger.transactions, changed];
  const next: Ledger = {
    ...ledger, transactions, version: ledger.version + 1,
    receipts: [...ledger.receipts, { key: command.key, fingerprint: signature, resultVersion: version, transactionId: command.id }],
  };
  validateCurrent(next);
  return { ledger: next, version, replayed: false };
}

export function accounting(ledger: Ledger, asOf: LocalDate, reserves: readonly Reserve[] = []) {
  date(asOf);
  const accounts = new Map(ledger.accounts.map(account => [account.id, 0n]));
  const liabilities = new Map(ledger.liabilities.map(liability => [liability.id, 0n]));
  const liquidIds = new Set(ledger.accounts.filter(account => account.liquid).map(account => account.id));
  for (const { operation } of active(ledger, asOf)) {
    for (const posting of postings(operation)) {
      const balances = posting.target === 'account' ? accounts : liabilities;
      const original = balances.get(posting.targetId);
      if (original === undefined) fail('Unknown posting target', 'invariant_violation');
      balances.set(posting.targetId, original + posting.amount);
    }
  }

  const available = new Map(accounts);
  const reserveIds = new Set<string>();
  const ordered = [...reserves].sort((a, b) => compare(a.activatedOn, b.activatedOn) || compare(a.id, b.id));
  const coverage = ordered.flatMap(reserve => {
    positive(reserve.amount);
    if (!reserve.id || reserveIds.has(reserve.id)) fail('Duplicate or empty reserve ID');
    reserveIds.add(reserve.id);
    if (!liquidIds.has(reserve.accountId)) fail('Reserve requires a liquid account');
    const validStart = date(reserve.activatedOn);
    const validEnd = reserve.releasedOn && date(reserve.releasedOn);
    if (validEnd && validEnd < validStart) fail('Reserve release precedes activation');
    if (validStart > asOf || (validEnd && validEnd <= asOf)) return [];
    const remaining = max(0n, available.get(reserve.accountId) ?? 0n);
    const backed = min(remaining, reserve.amount);
    available.set(reserve.accountId, remaining - backed);
    return [{ ...reserve, backed, unbacked: reserve.amount - backed }];
  });
  const actual = sum(accounts.values());
  const liquid = sum([...liquidIds].map(id => accounts.get(id) ?? 0n));
  const reserved = sum(coverage.map(item => item.amount));
  const backed = sum(coverage.map(item => item.backed));
  return {
    accounts, liabilities, coverage, actual, liquid, reserved, backed, unbacked: reserved - backed,
    free: liquid - reserved, netWorth: actual - sum(liabilities.values()),
  };
}

export function checkNewReserve(ledger: Ledger, asOf: LocalDate, reserves: readonly Reserve[], proposed: Reserve) {
  if (proposed.activatedOn !== asOf || proposed.releasedOn) fail('New reserve must be active on the current date');
  const before = accounting(ledger, asOf, reserves);
  const available = (before.accounts.get(proposed.accountId) ?? 0n) - sum(
    before.coverage.filter(item => item.accountId === proposed.accountId).map(item => item.amount),
  );
  if (positive(proposed.amount) > available) fail('Reserve exceeds available funds', 'invariant_violation');
  return accounting(ledger, asOf, [...reserves, proposed]);
}

export function reconcile(ledger: Ledger, accountId: string, asOf: LocalDate, observed: Money) {
  const computed = accounting(ledger, asOf).accounts.get(accountId);
  if (computed === undefined) fail('Unknown account');
  return { computed, observed: storedMoney(observed), difference: observed - computed };
}

export function quickExpense(input: string, categories: ReadonlyMap<string, readonly string[]>, defaultAccountId?: string) {
  const match = /^([^\d]+?)\s+([\d][\d ,.\u00a0\u202f]*)$/u.exec(input.trim());
  if (!match?.[1] || !match[2]) return { needsReview: true as const };
  const label = match[1].trim().toLocaleLowerCase('ru');
  try {
    const amount = positive(parseKzt(match[2]));
    const matches = categories.get(label) ?? [];
    return { amount, label, categoryId: matches.length === 1 ? matches[0] : undefined, accountId: defaultAccountId,
      needsReview: matches.length !== 1 || !defaultAccountId };
  } catch {
    return { needsReview: true as const };
  }
}

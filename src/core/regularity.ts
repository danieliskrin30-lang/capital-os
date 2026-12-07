import { active } from './accounting.js';
import { compare, contains, daysBetween, monthlyDate, period } from './dates.js';
import type { Period } from './dates.js';
import type { Ledger } from './model.js';
import type { Money } from './money.js';

export function recurringCandidates(ledger: Ledger, range: Period) {
  period(range);
  const groups = new Map<string, { categoryId: string; payee: string; dates: { id: string; date: string; amount: Money }[] }>();
  for (const { id, operation } of active(ledger)) {
    if (operation.kind !== 'expense' || operation.oneOff || operation.scheduledEventId ||
      !operation.payee?.trim() || !contains(range, operation.date)) continue;
    const payee = operation.payee.trim().normalize('NFKC').toLocaleLowerCase('ru').replace(/\s+/gu, ' ');
    const key = JSON.stringify([operation.categoryId, payee]);
    const group = groups.get(key) ?? { categoryId: operation.categoryId, payee, dates: [] };
    group.dates.push({ id, date: operation.date, amount: operation.amount });
    groups.set(key, group);
  }

  return [...groups.values()].flatMap(group => {
    const rows = group.dates.sort((a, b) => compare(a.date, b.date) || compare(a.id, b.id));
    const match = rows.find(first => {
      const second = rows.find(row => Math.abs(daysBetween(monthlyDate(first.date, 1), row.date)) <= 3);
      const third = rows.find(row => Math.abs(daysBetween(monthlyDate(first.date, 2), row.date)) <= 3);
      if (!second || !third) return false;
      const orderedAmounts = [first.amount, second.amount, third.amount].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      const median = orderedAmounts[1]!;
      if (!orderedAmounts.every(amount => amount * 10n >= median * 9n && amount * 10n <= median * 11n)) return false;
      return true;
    });
    if (!match) return [];
    const second = rows.find(row => Math.abs(daysBetween(monthlyDate(match.date, 1), row.date)) <= 3)!;
    const third = rows.find(row => Math.abs(daysBetween(monthlyDate(match.date, 2), row.date)) <= 3)!;
    return [{ categoryId: group.categoryId, payee: group.payee, anchor: match.date, evidence: [match, second, third] }];
  }).sort((a, b) => compare(a.categoryId, b.categoryId) || compare(a.payee, b.payee));
}

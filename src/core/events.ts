import { active } from './accounting.js';
import { addDays, date, daysBetween, monthlyDate, period } from './dates.js';
import type { LocalDate, Period } from './dates.js';
import { fail, positive, storedMoney } from './money.js';
import { incomeKinds } from './model.js';
import type { FinancialEvent, Ledger, SettlementLink } from './model.js';

export function eventStatus(event: FinancialEvent, asOf: LocalDate) {
  date(asOf);
  if (event.date !== null) date(event.date);
  if (!event.id.trim() || !['planned', 'confirmed', 'cancelled'].includes(event.state) ||
    !['income', 'payment', 'reminder'].includes(event.kind)) fail('Invalid event');
  if (event.kind === 'reminder') {
    if (event.amount !== 0n || event.settled !== 0n) fail('Reminder cannot have a money movement');
  } else positive(event.amount);
  if (storedMoney(event.settled) < 0n || event.settled > event.amount) fail('Invalid settlement amount');
  if (event.kind === 'income' && (!event.incomeKind || !incomeKinds.includes(event.incomeKind))) fail('Income event requires classification');
  if (event.salary && (event.kind !== 'income' || event.incomeKind !== 'earned')) fail('Salary must be earned income');
  const remaining = event.amount - event.settled;
  if (event.state === 'cancelled') return { remaining, status: 'cancelled' as const };
  if (event.kind !== 'reminder' && remaining === 0n) return { remaining, status: 'settled' as const };
  if (event.date && event.date < asOf) return { remaining, status: 'delayed' as const };
  return { remaining, status: event.state };
}

export function applySettlements(events: readonly FinancialEvent[], links: readonly SettlementLink[], ledger: Ledger, asOf: LocalDate) {
  const eventById = new Map(events.map(event => [event.id, event]));
  if (eventById.size !== events.length) fail('Duplicate event ID');
  const operations = new Map(active(ledger).map(row => [row.id, row.operation]));
  const totals = new Map<string, bigint>();
  const used = new Set<string>();
  for (const link of links) {
    positive(link.amount);
    const event = eventById.get(link.eventId);
    const operation = operations.get(link.transactionId);
    if (!event || !operation || used.has(link.transactionId) || link.amount !== operation.amount) fail('Invalid or duplicate settlement link');
    const compatible = (event.kind === 'income' && operation.kind === 'income' && event.incomeKind === operation.incomeKind) ||
      (event.kind === 'payment' && operation.kind === 'expense' && operation.scheduledEventId === event.id &&
        (!event.categoryId || event.categoryId === operation.categoryId));
    if (!compatible || (event.accountId && (!('accountId' in operation) || event.accountId !== operation.accountId))) fail('Settlement does not match event');
    if (operation.date <= asOf) totals.set(event.id, (totals.get(event.id) ?? 0n) + link.amount);
    used.add(link.transactionId);
  }
  return events.map(event => {
    const item = { ...event, settled: totals.get(event.id) ?? 0n };
    eventStatus(item, asOf);
    return item;
  });
}

export interface Recurrence {
  id: string;
  anchor: LocalDate;
  interval: number;
  cadence: 'day' | 'week' | 'month' | 'year';
  end?: LocalDate;
}

export function occurrences(rule: Recurrence, range: Period, overrides: ReadonlyMap<LocalDate, LocalDate | null> = new Map()) {
  period(range);
  date(rule.anchor);
  if (rule.end) date(rule.end);
  if (!rule.id || !['day', 'week', 'month', 'year'].includes(rule.cadence) ||
    !Number.isSafeInteger(rule.interval) || rule.interval < 1 || rule.interval > 120 ||
    (rule.end && rule.end < rule.anchor)) fail('Invalid recurrence');
  const last = [...overrides.keys(), range.end].sort().at(-1)!;
  date(last);
  if (last > rule.anchor && daysBetween(rule.anchor, last) > 36_600) fail('Recurrence range too large');
  const results = [];
  for (let index = 0; ; index += 1) {
    const nominal = rule.cadence === 'week' || rule.cadence === 'day'
      ? addDays(rule.anchor, index * (rule.cadence==='week'?7:1) * rule.interval)
      : monthlyDate(rule.anchor, index * rule.interval * (rule.cadence === 'year' ? 12 : 1));
    if (nominal > last || (rule.end && nominal > rule.end)) break;
    const effective = overrides.has(nominal) ? overrides.get(nominal) : nominal;
    if (effective && date(effective) >= range.start && effective < range.end) {
      results.push({ key: rule.id + ':' + nominal, nominal, date: effective });
    }
  }
  return results.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1);
}

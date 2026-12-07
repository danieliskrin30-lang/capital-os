import { expenses } from './analytics.js';
import { addDays, compare, contains, date, daysBetween, monthlyDate, period } from './dates.js';
import type { LocalDate, Period } from './dates.js';
import { fail, max, min, ratio, storedMoney, sum } from './money.js';
import type { Budget, Ledger } from './model.js';

function nextBoundary(day: LocalDate, cadence: Budget['cadence']): LocalDate {
  if (cadence === 'month') return monthlyDate(day.slice(0, 7) + '-01', 1);
  if (cadence === 'day') return addDays(day, 1);
  if (cadence !== 'week') fail('Unknown budget cadence');
  const weekday = new Date(Date.parse(day)).getUTCDay();
  return addDays(day, 7 - ((weekday + 6) % 7));
}

export function validateBudgets(ledger: Ledger, budgets: readonly Budget[]) {
  const ids = new Set<string>();
  for (const budget of budgets) {
    date(budget.start);
    if (!budget.id || ids.has(budget.id)) fail('Duplicate or empty budget ID');
    ids.add(budget.id);
    if (budget.end) period({ start: budget.start, end: budget.end });
    if (storedMoney(budget.limit) < 0n) fail('Invalid budget limit');
    if (budget.categoryId && !ledger.categories.some(category => category.id === budget.categoryId && category.direction === 'expense')) fail('Unknown expense category');
    nextBoundary(budget.start, budget.cadence);
  }
  for (const [index, budget] of budgets.entries()) {
    if (budgets.slice(index + 1).some(other => budget.categoryId === other.categoryId && budget.cadence === other.cadence &&
      (!budget.end || other.start < budget.end) && (!other.end || budget.start < other.end))) fail('Overlapping budget configuration');
  }
}

export function budgetReports(ledger: Ledger, budgets: readonly Budget[], asOf: LocalDate, view: Period) {
  date(asOf);
  period(view);
  validateBudgets(ledger, budgets);
  const { cash, consumption } = expenses(ledger, asOf);
  const reports = budgets.flatMap(budget => {
    const categoryIds = new Set([budget.categoryId, ...ledger.categories.filter(category =>
      budget.categoryId && category.parentId === budget.categoryId).map(category => category.id)]);
    const matches = (row: { categoryId: string }) => budget.categoryId === undefined || categoryIds.has(row.categoryId);
    const scopedCash = cash.filter(matches);
    const scopedConsumption = consumption.filter(matches);
    const result = [];
    let carry = 0n;
    const end = budget.end && budget.end < view.end ? budget.end : view.end;
    if (end > budget.start && daysBetween(budget.start, end) > 36_600) fail('Budget history is too long');
    for (let start = budget.start; start < end; ) {
      const next = nextBoundary(start, budget.cadence);
      const range = { start, end: budget.end && budget.end < next ? budget.end : next };
      const closed = range.end <= addDays(asOf, 1);
      const cashActual = sum(scopedCash.filter(row => contains(range, row.date)).map(row => row.amount));
      const planningActual = sum(scopedConsumption.filter(row => contains(range, row.date)).map(row => row.amount));
      const effectiveLimit = budget.limit + carry;
      const remaining = effectiveLimit - planningActual;
      const carryOut = closed && budget.carry ? min(effectiveLimit, max(0n, remaining)) : 0n;
      if (range.end > view.start) result.push({
        budget, range, closed, carryIn: carry, carryOut, cashActual, planningActual, effectiveLimit, remaining,
        utilization: ratio(planningActual, effectiveLimit), exceeded: remaining < 0n,
      });
      carry = carryOut;
      start = range.end;
    }
    return result;
  });

  const notes = activeStockpiles(ledger, asOf);
  return reports.sort((a, b) => compare(a.range.start, b.range.start) || compare(a.budget.id, b.budget.id)).map(row => {
    const hasStockpile = notes.some(note => contains(row.range, note.date) &&
      (row.budget.categoryId === undefined || row.budget.categoryId === note.categoryId ||
        ledger.categories.some(category => category.id === note.categoryId && category.parentId === row.budget.categoryId)));
    const longer = reports.filter(other => other.budget.cadence !== 'day' &&
      other.budget.categoryId === row.budget.categoryId && contains(other.range, row.range.start));
    const contextual = row.exceeded && row.budget.cadence === 'day' && hasStockpile && longer.length > 0 && longer.every(other => !other.exceeded);
    return { ...row, contextual, hardWarning: row.exceeded && !contextual };
  });
}

function activeStockpiles(ledger: Ledger, asOf: LocalDate) {
  return ledger.transactions.flatMap(transaction => {
    const row = transaction.revisions.at(-1);
    const operation = row?.operation;
    return !row?.void && operation?.kind === 'expense' && operation.date <= asOf &&
      (operation.coverageDays ?? 0) > 1 ? [operation] : [];
  });
}

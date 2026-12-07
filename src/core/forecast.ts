import { accounting, active } from './accounting.js';
import { capital } from './capital.js';
import { addDays, compare, contains, date, listDays, period } from './dates.js';
import type { LocalDate } from './dates.js';
import { eventStatus } from './events.js';
import { fail, round, storedMoney, sum } from './money.js';
import type { Money } from './money.js';
import type { FinancialEvent, HistoryCoverage, Ledger, RegularExpensePlan, Reserve } from './model.js';

export const horizons = [7, 14, 30, 90, 365] as const;
export type Horizon = typeof horizons[number];
export type Scenario = 'base' | 'conservative' | 'optimistic';

function statistic(values: readonly Money[], scenario: Scenario): Money {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  if (scenario === 'base') return round(sorted[13]! + sorted[14]!, 2n);
  return sorted[scenario === 'optimistic' ? 6 : 20]!;
}

export function validateExpensePlans(ledger: Ledger, plans: readonly RegularExpensePlan[], evidence: readonly HistoryCoverage[]) {
  const categories = new Set(ledger.categories.filter(category => category.direction === 'expense').map(category => category.id));
  for (const [index, plan] of plans.entries()) {
    date(plan.start);
    if (plan.end) period({ start: plan.start, end: plan.end });
    if (!categories.has(plan.categoryId) || storedMoney(plan.amountPerDay) < 0n) fail('Invalid regular expense plan');
    if (plans.slice(index + 1).some(other => other.categoryId === plan.categoryId &&
      (!plan.end || other.start < plan.end) && (!other.end || plan.start < other.end))) fail('Overlapping regular expense plans');
  }
  for (const item of evidence) {
    period(item.period);
    if (!categories.has(item.categoryId)) fail('Unknown coverage category');
  }
}

export interface ForecastInput {
  ledger: Ledger;
  asOf: LocalDate;
  events: readonly FinancialEvent[];
  reserves?: readonly Reserve[];
  plans?: readonly RegularExpensePlan[];
  coverage?: readonly HistoryCoverage[];
  horizon?: Horizon;
  scenario?: Scenario;
  goalPlan?: Omit<Parameters<typeof capital>[2], 'reserves'>;
}

export function forecast(input: ForecastInput) {
  const { ledger, asOf, events, reserves = [], plans = [], coverage = [], horizon = 30, scenario = 'base' } = input;
  date(asOf);
  if (!horizons.includes(horizon) || !['base', 'conservative', 'optimistic'].includes(scenario)) fail('Unsupported forecast options');
  const start = addDays(asOf, 1);
  const snapshot = accounting(ledger, asOf, reserves);
  validateExpensePlans(ledger, plans, coverage);
  const categories = ledger.categories.filter(category => category.direction === 'expense' && !category.archived).map(category => category.id);
  const historyDays = listDays({ start: addDays(asOf, -28), end: asOf });
  const observations = new Map<string, Map<LocalDate, Money>>();
  for (const { operation } of active(ledger, addDays(asOf, -1))) {
    if (operation.kind !== 'expense' || operation.oneOff || operation.scheduledEventId || operation.date < historyDays[0]!) continue;
    const bucket = observations.get(operation.categoryId) ?? new Map<LocalDate, Money>();
    bucket.set(operation.date, (bucket.get(operation.date) ?? 0n) + operation.amount);
    observations.set(operation.categoryId, bucket);
  }
  const averages = new Map<string, Money>();
  for (const category of categories) {
    const ranges = coverage.filter(item => item.categoryId === category);
    if (historyDays.every(day => ranges.some(item => contains(item.period, day)))) {
      averages.set(category, statistic(historyDays.map(day => observations.get(category)?.get(day) ?? 0n), scenario));
    }
  }

  const eventIds = new Set<string>();
  const dated: { event: FinancialEvent; date: LocalDate; nominalDate: LocalDate; remaining: Money }[] = [];
  const undatedIncome = [];
  const excluded = [];
  for (const event of events) {
    if (eventIds.has(event.id)) fail('Duplicate forecast event');
    eventIds.add(event.id);
    const { remaining, status } = eventStatus(event, asOf);
    if (event.categoryId && event.kind === 'payment' &&
      !ledger.categories.some(category => category.id === event.categoryId && category.direction === 'expense')) fail('Unknown payment category');
    if (event.accountId && !ledger.accounts.some(account => account.id === event.accountId)) fail('Unknown event account');
    if (!remaining || status === 'cancelled' || event.kind === 'reminder') continue;
    if (event.kind === 'income' && event.date === null) {
      undatedIncome.push({ id: event.id, remaining, incomeKind: event.incomeKind, status });
      continue;
    }
    if (!event.date) { excluded.push({ id: event.id, reason: 'undated_payment' as const, remaining }); continue; }
    if (event.kind === 'income' && event.date < asOf) {
      excluded.push({ id: event.id, reason: 'needs_new_date' as const, remaining });
      continue;
    }
    if (event.kind === 'payment' && event.date < asOf && !event.required) {
      excluded.push({ id: event.id, reason: 'needs_new_date' as const, remaining });
      continue;
    }
    if (scenario === 'conservative' && event.kind === 'income' && event.state !== 'confirmed') {
      excluded.push({ id: event.id, reason: 'unconfirmed' as const, remaining });
      continue;
    }
    if (event.accountId && ledger.accounts.some(account => account.id === event.accountId && !account.liquid)) {
      excluded.push({ id: event.id, reason: 'non_liquid_account' as const, remaining });
      continue;
    }
    dated.push({ event, date: event.date < start ? start : event.date, nominalDate: event.date, remaining });
  }
  dated.sort((a, b) => compare(a.date, b.date) || compare(a.event.id, b.event.id));

  let balance = snapshot.liquid;
  const projectedReserves = snapshot.coverage.map(item => ({ ...item }));
  const days = listDays({ start, end: addDays(start, horizon) }).map(day => {
    const items = dated.filter(item => item.date === day);
    const payments = items.filter(item => item.event.kind === 'payment');
    const income = sum(items.filter(item => item.event.kind === 'income').map(item => item.remaining));
    const scheduled = sum(payments.map(item => item.remaining));
    const coveredCategories = new Set(payments.map(item => item.event.categoryId));
    const estimated = [];
    const uncovered = [];
    for (const category of categories) {
      if (coveredCategories.has(category)) continue;
      const observed = averages.get(category);
      if (observed !== undefined) {
        estimated.push({ category, amount: observed, source: 'history' as const });
        continue;
      }
      const plan = plans.find(item => item.categoryId === category && item.start <= day && (!item.end || day < item.end));
      if (plan) estimated.push({ category, amount: plan.amountPerDay, source: 'user_budget' as const });
      else uncovered.push(category);
    }
    const closingEvents = new Set(payments.map(({ event }) => event.id));
    for (const reserve of projectedReserves) {
      if (reserve.target === 'event' && closingEvents.has(reserve.targetId)) reserve.amount = 0n;
    }

    balance += income - scheduled - sum(estimated.map(row => row.amount));
    const reserved = sum(projectedReserves.filter(reserve => !reserve.releasedOn || reserve.releasedOn > day).map(reserve => reserve.amount));
    return { day, balance, free: balance - reserved, reserved, income, scheduled, estimated, uncovered, events: items };
  });
  const cashGap = snapshot.liquid < 0n ? asOf : days.find(row => row.balance < 0n)?.day;
  const freeGap = snapshot.free < 0n ? asOf : days.find(row => row.free < 0n)?.day;
  const nextSalary = dated.find(row => row.event.salary === true);
  const salaryDay = nextSalary && days.find(item => item.day === nextSalary.date);
  const goalProjections = input.goalPlan && capital(ledger, asOf, { ...input.goalPlan, reserves }).goals.map(goal => ({
    id: goal.id,
    backed: goal.backed,
    planned: goal.planned,
    alreadyReached: goal.reached,
    conditionalDate: goal.projectedDate && goal.projectedDate < addDays(start, horizon) ? goal.projectedDate : undefined,
  }));
  return { scenario, horizon, snapshot, days, cashGap, freeGap, excluded, undatedIncome, goalProjections,
    undatedIncomeTotal: sum(undatedIncome.map(row => row.remaining)),
    coverageIncomplete: days.some(row => row.uncovered.length > 0) || excluded.some(row => row.reason === 'undated_payment' || row.reason === 'needs_new_date'),
    fullDaysBeforeCashGap: cashGap === asOf ? 0 : cashGap ? days.findIndex(row => row.day === cashGap) : undefined,
    nextSalaryDate: nextSalary?.date, salaryDay,
  };
}

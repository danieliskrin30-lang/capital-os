import { active, accounting } from './accounting.js';
import { addDays, compare, contains, date, daysBetween, period } from './dates.js';
import type { LocalDate, Period } from './dates.js';
import { distribute, fail, max, min, ratio, sum } from './money.js';
import type { Money, Ratio } from './money.js';
import type { Ledger } from './model.js';

interface ExpenseRow {
  id: string;
  date: LocalDate;
  categoryId: string;
  amount: Money;
  essential?: boolean;
  oneOff?: boolean;
}

export function expenses(ledger: Ledger, asOf?: LocalDate) {
  const rows = active(ledger, asOf).sort((a, b) => compare(a.operation.date, b.operation.date) || compare(a.id, b.id));
  const purchases = new Map<string, { row: ExpenseRow; parts: { date: LocalDate; amount: Money }[] }>();
  const cash: ExpenseRow[] = [];
  const consumption: ExpenseRow[] = [];
  for (const { id, operation } of rows) {
    if (operation.kind !== 'expense') continue;
    const row = { id, date: operation.date, categoryId: operation.categoryId, amount: operation.amount,
      essential: operation.essential, oneOff: operation.oneOff };
    const schedule = operation.allocations ?? (operation.coverageDays
      ? distribute(operation.amount, operation.coverageDays).map((amount, index) => ({ date: addDays(operation.date, index), amount }))
      : [{ date: operation.date, amount: operation.amount }]);
    const parts = schedule
      .map(part => ({ ...part })).sort((a, b) => compare(a.date, b.date));
    purchases.set(id, { row, parts });
    cash.push(row);
  }
  for (const { id, operation } of rows) {
    if (operation.kind !== 'refund') continue;
    const purchase = purchases.get(operation.originalId);
    if (!purchase) fail('Missing purchase for refund', 'invariant_violation');
    const refund = { ...purchase.row, id, date: operation.date, amount: -operation.amount };
    cash.push(refund);
    let remaining = operation.amount;
    for (const part of [...purchase.parts].reverse()) {
      if (remaining === 0n || part.date <= operation.date) break;
      const reduction = min(remaining, part.amount);
      part.amount -= reduction;
      remaining -= reduction;
    }
    if (remaining > 0n) consumption.push({ ...refund, amount: -remaining });
  }
  for (const { row, parts } of purchases.values()) {
    consumption.push(...parts.filter(part => part.amount > 0n).map(part => ({ ...row, ...part })));
  }
  return { cash, consumption };
}

function add(map: Map<string, Money>, key: string, amount: Money) {
  map.set(key, (map.get(key) ?? 0n) + amount);
}

export function analytics(ledger: Ledger, range: Period, options: { coveredFrom?: LocalDate; asOf?: LocalDate } = {}) {
  period(range);
  const asOf = date(options.asOf ?? addDays(range.end, -1));
  const income = { earned: 0n, parental_support: 0n, gift: 0n, other_external: 0n };
  const sources = new Map<string, Money>();
  for (const { operation } of active(ledger, asOf)) {
    if (operation.kind === 'income' && contains(range, operation.date)) {
      income[operation.incomeKind] += operation.amount;
      add(sources, operation.sourceId ?? operation.incomeKind, operation.amount);
    }
  }
  const rows = expenses(ledger, asOf);
  const cash = rows.cash.filter(row => contains(range, row.date));
  const consumption = rows.consumption.filter(row => contains(range, row.date));
  const gross = sum(cash.filter(row => row.amount > 0n).map(row => row.amount));
  const refunds = -sum(cash.filter(row => row.amount < 0n).map(row => row.amount));
  const cashActual = gross - refunds;
  const totalIncome = sum(Object.values(income));
  const essential = sum(cash.filter(row => row.essential === true && row.amount > 0n).map(row => row.amount));
  const optional = sum(cash.filter(row => row.essential === false && row.amount > 0n).map(row => row.amount));
  const byCategory = new Map<string, Money>();
  const consumptionByCategory = new Map<string, Money>();
  cash.forEach(row => add(byCategory, row.categoryId, row.amount));
  consumption.forEach(row => add(consumptionByCategory, row.categoryId, row.amount));

  const coveredFrom = options.coveredFrom && date(options.coveredFrom);
  const coveredDays = coveredFrom && coveredFrom <= range.start && asOf >= addDays(range.end, -1)
    ? daysBetween(range.start, range.end) : 0;
  const completeMonths = coveredDays > 0 && range.start.endsWith('-01') && range.end.endsWith('-01')
    ? (Number(range.end.slice(0, 4)) - Number(range.start.slice(0, 4))) * 12 +
      Number(range.end.slice(5, 7)) - Number(range.start.slice(5, 7)) : 0;

  return {
    income, totalIncome, sources, sourceShares: new Map([...sources].map(([key, amount]) => [key, ratio(amount, totalIncome)])),
    gross, refunds, cashActual, consumptionActual: sum(consumption.map(row => row.amount)),
    byCategory, consumptionByCategory, essential, optional, unclassified: gross - essential - optional,
    essentialShare: ratio(essential, gross), optionalShare: ratio(optional, gross),
    savingsRate: ratio(totalIncome - cashActual, totalIncome),
    earnedShare: ratio(income.earned, totalIncome), earnedEssentialCoverage: ratio(income.earned, essential),
    averageDay: ratio(cashActual, BigInt(coveredDays)), averageMonth: ratio(cashActual, BigInt(completeMonths)),
    averagePurchase: ratio(gross, BigInt(cash.filter(row => row.amount > 0n).length)),
    oneOff: sum(cash.filter(row => row.oneOff).map(row => row.amount)),
  };
}

export function comparePeriods(ledger: Ledger, current: Period, previous: Period, options: {
  coveredFrom: LocalDate; asOf: LocalDate; mode: 'full' | 'elapsed';
}) {
  period(current);
  period(previous);
  date(options.coveredFrom);
  date(options.asOf);
  if (previous.end > current.start) fail('Comparison periods overlap');
  const observedEnd = addDays(options.asOf, 1);
  if (options.coveredFrom > previous.start || observedEnd <= current.start ||
      (options.mode === 'full' && observedEnd < current.end)) return undefined;
  const comparableDays = Math.min(daysBetween(current.start, current.end),
    daysBetween(previous.start, previous.end), daysBetween(current.start, observedEnd));
  const ranges = options.mode === 'full' ? [current, previous] : [current, previous]
    .map(range => ({ start: range.start, end: addDays(range.start, comparableDays) }));
  const actual = analytics(ledger, ranges[0]!, options);
  const baseline = analytics(ledger, ranges[1]!, options);
  const change = actual.cashActual - baseline.cashActual;
  const increases = [...new Set([...actual.byCategory.keys(), ...baseline.byCategory.keys()])]
    .map(categoryId => ({ categoryId, change: (actual.byCategory.get(categoryId) ?? 0n) - (baseline.byCategory.get(categoryId) ?? 0n) }))
    .filter(row => row.change > 0n)
    .sort((a, b) => a.change === b.change ? compare(a.categoryId, b.categoryId) : a.change > b.change ? -1 : 1);
  return { actual, baseline, change, relative: ratio(change, baseline.cashActual), increases };
}

function median(values: readonly Money[]): Ratio {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? { numerator: sorted[middle]!, denominator: 1n }
    : { numerator: sorted[middle - 1]! + sorted[middle]!, denominator: 2n };
}

export function detectAnomaly(ledger: Ledger, transactionId: string, settings: {
  floorByCategory: ReadonlyMap<string, Money>; historyDays?: number; minimum?: number;
}) {
  const row = active(ledger).find(item => item.id === transactionId);
  if (!row || row.operation.kind !== 'expense') return undefined;
  const purchase = row.operation;
  const floor = settings.floorByCategory.get(purchase.categoryId);
  const window = settings.historyDays ?? 90;
  const minimum = settings.minimum ?? 8;
  if (!Number.isSafeInteger(window) || window < 1 || !Number.isSafeInteger(minimum) || minimum < 1) fail('Invalid anomaly settings');
  if (floor === undefined || floor <= 0n) return undefined;
  const start = addDays(purchase.date, -window);
  const values = active(ledger).flatMap(({ operation }) => operation.kind === 'expense' && !operation.oneOff &&
    operation.categoryId === purchase.categoryId && operation.date >= start && operation.date < purchase.date ? [operation.amount] : []);
  if (values.length < minimum) return undefined;
  const center = median(values);
  const deviation = median(values.map(value => {
    const delta = value * center.denominator - center.numerator;
    return delta < 0n ? -delta : delta;
  }));
  const denominator = center.denominator * deviation.denominator;
  const numerator = center.numerator * deviation.denominator + max(3n * deviation.numerator, floor * denominator);
  return { unusual: purchase.amount * denominator > numerator, threshold: { numerator, denominator }, observations: values.length };
}

export function balanceSeries(ledger: Ledger, dates: readonly LocalDate[]) {
  return dates.map(day => {
    const snapshot = accounting(ledger, day);
    return { day, balance: snapshot.actual, netWorth: snapshot.netWorth };
  });
}

export function cashFlowSeries(ledger: Ledger, range: Period, asOf: LocalDate, cadence: 'day' | 'month' = 'day') {
  period(range);
  date(asOf);
  const points = new Map<LocalDate, { day: LocalDate; income: Money; expense: Money }>();
  function bucket(day: LocalDate) {
    const key = cadence === 'month' ? day.slice(0, 7) + '-01' : day;
    const row = points.get(key) ?? { day: key, income: 0n, expense: 0n };
    points.set(key, row);
    return row;
  }
  for (const { operation } of active(ledger, asOf)) {
    if (operation.kind === 'income' && contains(range, operation.date)) bucket(operation.date).income += operation.amount;
  }
  for (const item of expenses(ledger, asOf).cash) {
    if (contains(range, item.date)) bucket(item.date).expense += item.amount;
  }
  return [...points.values()].sort((a, b) => compare(a.day, b.day));
}

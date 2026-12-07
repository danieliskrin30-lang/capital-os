import { expect, it } from 'vitest';
import { accounting, addDays, applySettlements, capital, eventStatus, forecast, horizons, occurrences } from '../src/index.js';
import type { FinancialEvent, Reserve } from '../src/index.js';
import { jan, k, opening, post } from './fixtures.js';

const rent: FinancialEvent = { id: 'rent', kind: 'payment', date: '2026-01-03', amount: k(70_000), state: 'confirmed',
  settled: 0n, categoryId: 'rent', accountId: 'bank', required: true };
const salary: FinancialEvent = { id: 'salary', kind: 'income', date: '2026-01-06', amount: k(200_000),
  state: 'confirmed', settled: 0n, salary: true, incomeKind: 'earned' };
const help: FinancialEvent = { id: 'help', kind: 'income', date: null, amount: k(70_000), state: 'planned',
  settled: 0n, incomeKind: 'parental_support' };
const rentReserve: Reserve = { id: 'reserve-rent', target: 'event', targetId: 'rent', accountId: 'bank', amount: k(10_000), activatedOn: jan };

it('reproduces the CONTROL scenario from initial balance through partial salary and rent', () => {
  const initial = opening();
  const first = forecast({ ledger: initial, asOf: jan, events: [rent, salary, help], horizon: 7 });
  expect(first.snapshot.actual).toBe(k(20_000));
  expect(first.cashGap).toBe('2026-01-03');
  expect(first.days[1]!.balance).toBe(-k(50_000));
  expect(first.undatedIncomeTotal).toBe(k(70_000));
  expect(first.nextSalaryDate).toBe('2026-01-06');

  const initialReserved = accounting(initial, jan, [rentReserve]);
  expect(initialReserved).toMatchObject({ actual: k(20_000), reserved: k(10_000), free: k(10_000) });
  const firstPayment = post(initial, 'salary1', {
    kind: 'income', incomeKind: 'earned', sourceId: 'salary', amount: k(120_000), date: '2026-01-06', accountId: 'bank',
  });
  const links = [{ eventId: 'salary', transactionId: 'salary1', amount: k(120_000) }];
  const firstSettlement = applySettlements([salary, help], links, firstPayment, '2026-01-06');
  expect(accounting(firstPayment, '2026-01-06', [rentReserve])).toMatchObject({ actual: k(140_000), free: k(130_000) });
  expect(eventStatus(firstSettlement[0]!, '2026-01-06')).toMatchObject({ remaining: k(80_000), status: 'confirmed' });

  const secondPayment = post(firstPayment, 'salary2', {
    kind: 'income', incomeKind: 'earned', amount: k(80_000), date: '2026-01-07', accountId: 'bank',
  });
  expect(accounting(secondPayment, '2026-01-07').actual).toBe(k(220_000));
  expect(eventStatus(applySettlements([salary], [...links, { eventId: 'salary', transactionId: 'salary2', amount: k(80_000) }],
    secondPayment, '2026-01-07')[0]!, '2026-01-07').status).toBe('settled');

  const afterRent = post(secondPayment, 'paid', { kind: 'expense', amount: k(70_000), scheduledEventId: 'rent',
    categoryId: 'rent', date: '2026-01-07', accountId: 'bank', essential: true });
  const paidEvents = applySettlements([rent], [{ eventId: 'rent', transactionId: 'paid', amount: k(70_000) }], afterRent, '2026-01-07');
  const after = forecast({ ledger: afterRent, asOf: '2026-01-07', events: paidEvents,
    reserves: [{ ...rentReserve, releasedOn: '2026-01-07' }], horizon: 7 });
  expect(after.snapshot).toMatchObject({ actual: k(150_000), reserved: 0n, free: k(150_000) });
  expect(after.days.every(day => day.scheduled === 0n)).toBe(true);
});

it('includes the remaining monthly amounts as explicit events with no double counting', () => {
  const dates = ['2026-01-08', '2026-01-09', '2026-01-10', '2026-01-11', '2026-01-12', '2026-01-13'];
  const amounts = [10_000, 90_000, 11_000, 22_000, 5_000, 100_000];
  const events = amounts.map((amount, index): FinancialEvent => ({
    id: 'future-' + index, date: dates[index]!, amount: k(amount), state: 'planned', settled: 0n, kind: 'payment',
  }));
  const funded = post(opening(), 'funded', { kind: 'income', incomeKind: 'earned', amount: k(200_000), date: jan, accountId: 'bank' });
  const result = forecast({ ledger: funded, asOf: jan, events: [...events, rent, help] });
  expect(result.days.reduce((sum, day) => sum + day.scheduled, 0n)).toBe(k(308_000));
  expect(result.days.at(-1)?.balance).toBe(-k(88_000));
});

it('uses a 3000 KZT budget without history and gives an explicit payment the category day', () => {
  const result = forecast({
    ledger: opening(), asOf: jan, horizon: 7, events: [help,
      { ...rent, id: 'food-payment', date: '2026-01-02', categoryId: 'food', amount: k(5_000) }],
    plans: [{ categoryId: 'food', amountPerDay: k(3_000), start: jan }],
  });
  expect(result.days[0]).toMatchObject({ scheduled: k(5_000), balance: k(15_000), estimated: [] });
  expect(result.days[1]).toMatchObject({ balance: k(12_000), estimated: [{ category: 'food', amount: k(3_000), source: 'user_budget' }] });
  expect(result.undatedIncomeTotal).toBe(k(70_000));
  expect(result.coverageIncomplete).toBe(true);
});

it('uses category coverage to distinguish actual zero days and versioned scenarios', () => {
  const asOf = '2026-02-01';
  let ledger = opening();
  for (let index = 0; index < 28; index += 1) {
    const amount = index < 9 ? 1000 : index < 19 ? 2000 : 4000;
    ledger = post(ledger, 'meal-' + index, { kind: 'expense', categoryId: 'food', date: addDays(asOf, index - 28),
      accountId: 'bank', amount: k(amount) });
  }
  const input = { ledger, asOf, plans: [{ categoryId: 'food', amountPerDay: k(9999), start: jan }],
    events: [{ ...salary, date: '2026-02-02', state: 'planned' as const }],
    coverage: [{ categoryId: 'food', period: { start: addDays(asOf, -28), end: asOf } }] };
  const expected = [['optimistic', 1000], ['base', 2000], ['conservative', 4000]] as const;
  for (const [scenario, amount] of expected) {
    const result = forecast({ ...input, scenario });
    expect(result.days[0]?.estimated).toEqual([{ category: 'food', amount: k(amount), source: 'history' }]);
    expect(result.days[0]?.income).toBe(k(scenario === 'conservative' ? 0 : 200_000));
  }
  for (const horizon of horizons) expect(forecast({ ...input, horizon }).days).toHaveLength(horizon);
});

it('releases a matching reserve when its projected expense is applied', () => {
  const result = forecast({ ledger: opening(100_000), asOf: jan, events: [rent], reserves: [rentReserve] });
  expect(result.days[1]).toMatchObject({ balance: k(30_000), reserved: 0n, free: k(30_000) });
});

it('keeps goal achievement based on backing and shows a conditional funded projection', () => {
  const reserve: Reserve = { id: 'r', target: 'fund', targetId: 'future', accountId: 'bank', amount: k(40_000), activatedOn: jan };
  const input = { reserves: [reserve], funds: [{ id: 'future', name: 'Фонд', kind: 'custom' as const }],
    goals: [{ id: 'goal', fundId: 'future', target: k(500_000), targetDate: '2026-06-01', monthlyAnchor: '2026-02-01' }],
    contributions: [{ id: 'later', goalId: 'goal', amount: k(460_000), date: '2026-06-01',
      accountId: 'bank', state: 'planned' as const }] };
  const goal = capital(opening(40_000), jan, input).goals[0];
  expect(goal).toMatchObject({ backed: k(40_000), reached: false, installmentCount: 5,
    requiredInstallment: k(92_000), projectedDate: '2026-06-01' });
  const unbacked = capital(opening(20_000), jan, { ...input, goals: [{ ...input.goals[0]!, target: k(40_000) }] }).goals[0];
  expect(unbacked).toMatchObject({ reserved: k(40_000), backed: k(20_000), unbacked: k(20_000), reached: false, planned: k(460_000) });
});

it('keeps calendar instance identity after moves and handles the short month', () => {
  const range = { start: jan, end: '2026-04-01' };
  const rule = { id: 'rent', cadence: 'month' as const, anchor: '2026-01-31', interval: 1 };
  expect(occurrences(rule, range, new Map([['2026-02-28', '2026-03-01']]))).toEqual([
    { key: 'rent:2026-01-31', nominal: '2026-01-31', date: '2026-01-31' },
    { key: 'rent:2026-02-28', nominal: '2026-02-28', date: '2026-03-01' },
    { key: 'rent:2026-03-31', nominal: '2026-03-31', date: '2026-03-31' },
  ]);
  expect(eventStatus({ ...salary, settled: k(120_000) }, '2026-01-07').status).toBe('delayed');
  expect(eventStatus({ ...salary, settled: k(120_000), state: 'cancelled' }, '2026-01-07').status).toBe('cancelled');
});

it('releases residual reservation on full projected settlement', () => {
  const reserved = { ...rentReserve, amount: k(75_000) };
  const projected = forecast({ ledger: opening(100_000), asOf: jan, events: [rent], reserves: [reserved] });
  expect(projected.days[1]).toMatchObject({ reserved: 0n, free: k(30_000) });
});

it('reports the outstanding part of partially received undated income separately', () => {
  const ledger = post(opening(), 'part', { kind: 'income', incomeKind: 'parental_support', amount: k(15_000), date: jan, accountId: 'bank' });
  const events = applySettlements([help], [{ eventId: help.id, transactionId: 'part', amount: k(15_000) }], ledger, jan);
  const result = forecast({ ledger, asOf: jan, events });
  expect(result.snapshot.actual).toBe(k(35_000));
  expect(result.undatedIncomeTotal).toBe(k(55_000));
  expect(result.days.every(day => day.income === 0n)).toBe(true);
});

it('exposes contribution-based goal dates as conditional and limits them to the selected horizon', () => {
  const goalPlan = {
    funds: [{ id: 'f', name: 'Цель', kind: 'custom' as const }],
    goals: [{ id: 'g', fundId: 'f', target: k(10_000) }],
    contributions: [{ id: 'one', goalId: 'g', accountId: 'bank', date: '2026-01-12', amount: k(10_000), state: 'planned' as const }],
  };
  const result = forecast({ ledger: opening(), asOf: jan, events: [], goalPlan, horizon: 14 });
  expect(result.goalProjections).toMatchObject([{ alreadyReached: false, backed: 0n, conditionalDate: '2026-01-12' }]);
  expect(forecast({ ledger: opening(), asOf: jan, events: [], goalPlan, horizon: 7 }).goalProjections?.[0]?.conditionalDate).toBeUndefined();
});

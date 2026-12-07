import { accounting } from './accounting.js';
import { compare, date, daysBetween, monthlyDate } from './dates.js';
import type { LocalDate } from './dates.js';
import { fail, max, min, positive, ratio, sum } from './money.js';
import type { Money, Ratio } from './money.js';
import type { Contribution, Fund, Goal, Ledger, Reserve } from './model.js';

export function capital(ledger: Ledger, asOf: LocalDate, input: {
  reserves: readonly Reserve[];
  funds: readonly Fund[];
  goals: readonly Goal[];
  contributions?: readonly Contribution[];
  averageEssential?: Ratio;
}) {
  const snapshot = accounting(ledger, asOf, input.reserves);
  const fundIds = new Set(input.funds.map(fund => fund.id));
  const goalIds = new Set(input.goals.map(goal => goal.id));
  if (fundIds.size !== input.funds.length || goalIds.size !== input.goals.length ||
    new Set(input.goals.map(goal => goal.fundId)).size !== input.goals.length) fail('Duplicate fund or goal');
  if (input.reserves.some(reserve => reserve.target === 'fund' && !fundIds.has(reserve.targetId))) fail('Unknown reserve fund');
  const contributions = input.contributions ?? [];
  const contributionIds = new Set<string>();
  for (const contribution of contributions) {
    positive(contribution.amount);
    date(contribution.date);
    if (!contribution.id || contributionIds.has(contribution.id) || !goalIds.has(contribution.goalId) ||
      !['planned', 'posted', 'cancelled'].includes(contribution.state) ||
      !ledger.accounts.some(account => account.id === contribution.accountId && account.liquid)) fail('Invalid planned contribution');
    contributionIds.add(contribution.id);
  }
  const funds = input.funds.map(fund => {
    const rows = snapshot.coverage.filter(item => item.target === 'fund' && item.targetId === fund.id);
    const reserved = sum(rows.map(row => row.amount));
    const backed = sum(rows.map(row => row.backed));
    return { ...fund, reserved, backed, unbacked: reserved - backed };
  });
  const goals = input.goals.map(goal => {
    positive(goal.target);
    if (goal.targetDate) date(goal.targetDate);
    if (goal.monthlyAnchor) date(goal.monthlyAnchor);
    const fund = funds.find(item => item.id === goal.fundId) ?? fail('Unknown goal fund');
    const left = max(0n, goal.target - fund.backed);
    const planned = contributions.filter(item => item.goalId === goal.id && item.state === 'planned' && item.date > asOf)
      .sort((a, b) => compare(a.date, b.date) || compare(a.id, b.id));
    let projected = fund.backed;
    let projectedDate: LocalDate | undefined;
    for (const contribution of planned) {
      projected += contribution.amount;
      if (left > 0n && projected >= goal.target && !projectedDate) projectedDate = contribution.date;
    }
    const installmentCount = countMonthlyDates(asOf, goal.targetDate, goal.monthlyAnchor);
    return { ...goal, reserved: fund.reserved, backed: fund.backed, unbacked: fund.unbacked, left,
      reached: left === 0n, progress: ratio(min(goal.target, fund.backed), goal.target)!,
      overshoot: max(0n, fund.backed - goal.target), planned: sum(planned.map(item => item.amount)),
      projected, projectedDate, installmentCount, requiredInstallment: installment(left, installmentCount) };
  });
  const emergency = sum(funds.filter(fund => fund.kind === 'emergency').map(fund => fund.backed));
  const essential = input.averageEssential;
  if (essential && essential.denominator <= 0n) fail('Invalid essential expense average');
  return { snapshot, funds, goals, emergency, emergencyMonths: essential && ratio(emergency * essential.denominator, essential.numerator) };
}

function countMonthlyDates(asOf: LocalDate, end?: LocalDate, anchor?: LocalDate): number | undefined {
  if (!end || !anchor) return undefined;
  if (end <= asOf) return 0;
  if (daysBetween(anchor, end) > 36_600) fail('Goal schedule is too long');
  let count = 0;
  for (let index = 0; ; index += 1) {
    const day = monthlyDate(anchor, index);
    if (day > end) return count;
    if (day > asOf) count += 1;
  }
}

function installment(left: Money, count?: number) {
  if (left === 0n) return 0n;
  if (!count) return undefined;
  const divisor = BigInt(count);
  return (left + divisor - 1n) / divisor;
}

export type Money = bigint;
export type Ratio = Readonly<{ numerator: bigint; denominator: bigint }>;
export const MAX_MONEY = (1n << 63n) - 1n;

export class FinanceError extends Error {
  constructor(readonly code: 'invalid_input' | 'overflow' | 'conflict' | 'invariant_violation', message: string) {
    super(message);
    this.name = 'FinanceError';
  }
}

export function fail(message: string, code: FinanceError['code'] = 'invalid_input'): never {
  throw new FinanceError(code, message);
}

export function storedMoney(value: Money): Money {
  if (typeof value !== 'bigint') fail('Expected integer minor units');
  if (value < -MAX_MONEY - 1n || value > MAX_MONEY) fail('Money outside storage range', 'overflow');
  return value;
}

export function positive(value: Money): Money {
  if (storedMoney(value) <= 0n) fail('Amount must be positive');
  return value;
}

export function parseKzt(input: string): Money {
  const match = /^([+-]?)(\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.](\d{1,2}))?$/u.exec(input.trim());
  if (!match || !match[2]) fail('Ambiguous or invalid KZT amount');
  const units = BigInt(match[2].replace(/\s/gu, ''));
  const fractional = BigInt((match[3] ?? '').padEnd(2, '0'));
  return storedMoney((units * 100n + fractional) * (match[1] === '-' ? -1n : 1n));
}

export function fromWire(input: string): Money {
  if (typeof input !== 'string' || !/^(?:0|-?[1-9]\d{0,18})$/u.test(input)) fail('Invalid minor-unit amount');
  return storedMoney(BigInt(input));
}

export function ratio(numerator: bigint, denominator: bigint): Ratio | undefined {
  return denominator > 0n ? { numerator, denominator } : undefined;
}

export function round(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) fail('Expected positive denominator');
  const sign = numerator < 0n ? -1n : 1n;
  const magnitude = numerator * sign;
  return sign * (magnitude / denominator + (2n * (magnitude % denominator) >= denominator ? 1n : 0n));
}

export function min(a: bigint, b: bigint): bigint { return a < b ? a : b; }
export function max(a: bigint, b: bigint): bigint { return a > b ? a : b; }
export function sum(values: Iterable<bigint>): bigint {
  let total = 0n;
  for (const value of values) total += value;
  return total;
}

export function distribute(amount: Money, count: number): Money[] {
  positive(amount);
  if (!Number.isSafeInteger(count) || count < 1 || count > 3660) fail('Invalid allocation length');
  const divisor = BigInt(count);
  return Array.from({ length: count }, (_, index) => amount / divisor + (BigInt(index) < amount % divisor ? 1n : 0n));
}

import { fail } from './money.js';

export type LocalDate = string;
export type Period = Readonly<{ start: LocalDate; end: LocalDate }>;
const dayMs = 86_400_000;

export function date(value: string): LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value < '0001-01-01') fail('Invalid local date');
  const timestamp = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) fail('Invalid local date');
  return value;
}

export function addDays(value: LocalDate, count: number): LocalDate {
  if (!Number.isSafeInteger(count)) fail('Invalid day offset');
  const next = new Date(Date.parse(date(value)) + count * dayMs);
  if (!Number.isFinite(next.valueOf())) fail('Date outside supported interval');
  return date(next.toISOString().slice(0, 10));
}

export function daysBetween(start: LocalDate, end: LocalDate): number {
  return (Date.parse(date(end)) - Date.parse(date(start))) / dayMs;
}

export function period(value: Period): Period {
  if (daysBetween(value.start, value.end) <= 0) fail('Invalid period');
  return value;
}

export function contains(value: Period, day: LocalDate): boolean {
  return day >= value.start && day < value.end;
}

export function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

export function listDays(value: Period): LocalDate[] {
  period(value);
  const count = daysBetween(value.start, value.end);
  if (count > 36_600) fail('Period is too long');
  return Array.from({ length: count }, (_, index) => addDays(value.start, index));
}

export function almatyDate(instant: Date): LocalDate {
  if (!Number.isFinite(instant.valueOf())) fail('Invalid instant');
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Almaty', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return date([get('year').padStart(4, '0'), get('month'), get('day')].join('-'));
}

export function monthlyDate(anchor: LocalDate, offset: number): LocalDate {
  date(anchor);
  if (!Number.isSafeInteger(offset) || Math.abs(offset) > 11_988) fail('Invalid month offset');
  const year = Number(anchor.slice(0, 4));
  const monthIndex = Number(anchor.slice(5, 7)) - 1 + offset;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12 + 1;
  if (targetYear < 1 || targetYear > 9999) fail('Date outside supported interval');
  const prefix = String(targetYear).padStart(4, '0') + '-' + String(targetMonth).padStart(2, '0');
  const leap = targetYear % 4 === 0 && (targetYear % 100 !== 0 || targetYear % 400 === 0);
  const maxDay = targetMonth === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(targetMonth) ? 30 : 31;
  return date(prefix + '-' + String(Math.min(Number(anchor.slice(8)), maxDay)).padStart(2, '0'));
}

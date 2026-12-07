import { ArrowDownLeft, ArrowUpRight, Banknote, BusFront, CalendarDays, CircleEllipsis, CreditCard, Gift, HandHeart, HeartPulse, House, Landmark, PiggyBank, Repeat2, ShieldAlert, Utensils, Wallet, WalletCards } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Account, FinancialEvent } from '../index.js';

export type Accent = 'emerald' | 'sand' | 'steel' | 'rose' | 'violet' | 'slate';
type Identity = { icon: LucideIcon; tone: Accent; color: string };
const accents = { emerald: '#57c691', sand: '#d5ae77', steel: '#82aeba', rose: '#d494a0', violet: '#a7a2d5', slate: '#a1b5ae' };
function visual(icon: LucideIcon, tone: Accent): Identity { return { icon, tone, color: accents[tone] }; }

const categories = {
  food: visual(Utensils,'sand'), housing: visual(House,'steel'), transport: visual(BusFront,'violet'),
  health: visual(HeartPulse,'rose'), subscriptions: visual(Repeat2,'emerald'), general: visual(CircleEllipsis,'slate'),
};
const custom = [visual(CircleEllipsis,'slate'), visual(CircleEllipsis,'sand'), visual(CircleEllipsis,'steel'), visual(CircleEllipsis,'violet')];
export function expenseIdentity(id: string) {
  if (Object.hasOwn(categories,id)) return categories[id as keyof typeof categories];
  const seed = [...id].reduce((sum, char) => sum + char.charCodeAt(0),0);
  return custom[seed % custom.length]!;
}
export function accountIdentity(account: Account) {
  if (account.kind === 'cash') return visual(Banknote,'sand');
  if (account.kind === 'savings') return visual(PiggyBank,'emerald');
  return account.kind === 'bank' ? visual(Landmark,'steel') : visual(Wallet,'slate');
}
export function eventIdentity(event: FinancialEvent) {
  if (event.kind === 'payment') return event.required ? visual(ShieldAlert,'sand') : visual(ArrowUpRight,'rose');
  if (event.kind === 'reminder') return visual(CalendarDays,'slate');
  if (event.salary) return visual(WalletCards,'emerald');
  if (event.incomeKind === 'gift') return visual(Gift,'violet');
  if (event.incomeKind === 'parental_support') return visual(HandHeart,'steel');
  return visual(ArrowDownLeft,'emerald');
}
export function eventDirection(event: FinancialEvent) {
  return event.kind === 'income' ? 'Поступление' : event.kind === 'reminder' ? 'Напоминание' : event.required ? 'Обязательство' : 'Расход';
}
export const transferIdentity = visual(CreditCard,'steel');

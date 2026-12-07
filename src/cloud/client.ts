import { CloudError } from './sync.js';
import type { OutboxItem, SyncTransport } from './sync.js';

type TelegramApp = {
  initData: string;
  ready(): void;
  expand(): void;
  onEvent?(name: string,fn: () => void): void;
  offEvent?(name: string,fn: () => void): void;
  HapticFeedback?: { notificationOccurred(type: 'success'): void };
};
export function telegramApp(): TelegramApp | undefined {
  return (window as Window & {Telegram?: {WebApp?: TelegramApp}}).Telegram?.WebApp;
}
let loading: Promise<void> | undefined;
export function loadTelegram() {
  if (telegramApp()) return Promise.resolve();
  return loading ??= new Promise<void>((resolve,reject) => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); loading = undefined; reject(new CloudError('sdk_unavailable')); };
    document.head.append(script);
  });
}
export const endpoint = import.meta.env.VITE_CAPITAL_API_URL as string | undefined;
const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export type CloudSession = {owner: string;token: string};

async function request<T>(payload: Record<string,unknown>, token?: string): Promise<T> {
  if (!endpoint || !publicKey) throw new CloudError('config');
  let response: Response;
  try {
    response = await fetch(endpoint,{
      method:'POST',headers:{'Content-Type':'application/json',apikey:publicKey,...(token ? {'x-capital-session':token} : {})},
      body:JSON.stringify(payload),cache:'no-store',signal:AbortSignal.timeout(20_000),
    });
  } catch { throw new CloudError('offline'); }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new CloudError(typeof answer.error === 'string' ? answer.error : 'offline');
  return answer as T;
}
export const beginSession = (initData: string) => request<CloudSession>({action:'session',initData});
export const refreshSession = (session: CloudSession) => request<CloudSession>({action:'refresh'},session.token);
export const endSession = (session: CloudSession) => request({action:'logout'},session.token);
export const transport = (session: CloudSession): SyncTransport => ({
  read: () => request({action:'read'},session.token),
  write: (item: OutboxItem) => request({action:'write', ...item},session.token),
});

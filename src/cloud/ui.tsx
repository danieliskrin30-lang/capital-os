import { useCallback,useEffect,useRef,useState } from 'react';
import { beginSession,endSession,endpoint,loadTelegram,refreshSession,telegramApp,transport } from './client.js';
import type { CloudSession } from './client.js';
import { CloudError,syncOnce } from './sync.js';
import type { Workspace,repository } from '../local/store.js';

type Store = ReturnType<typeof repository>;
export function useTelegramCloud() {
  const [init,setInit] = useState('');
  const [session,setSession] = useState<CloudSession>();
  const sessionRef = useRef<CloudSession | undefined>(undefined);
  useEffect(() => {
    if (!endpoint) return;
    let active = true;
    let unobserve: (() => void) | undefined;
    void loadTelegram().then(() => {
      const app = telegramApp();
      if (!active || !app?.initData) return;
      app.ready(); app.expand(); setInit(app.initData);
      const ensureField = () => document.activeElement?.scrollIntoView({block:'nearest'});
      app.onEvent?.('viewportChanged', ensureField);
      unobserve = () => app.offEvent?.('viewportChanged',ensureField);
    }).catch(() => {});
    return () => { active = false; unobserve?.(); };
  }, []);
  const assign = useCallback((value?: CloudSession) => { sessionRef.current = value; setSession(value); },[]);
  async function login() { assign(await beginSession(init)); }
  async function logout() {
    const previous = sessionRef.current;
    assign(undefined);
    if (previous) await endSession(previous);
  }
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(async () => {
      if (sessionRef.current !== session) return;
      try {
        const next = await refreshSession(session);
        if (sessionRef.current === session) assign(next);
        else await endSession(next);
      } catch { /* The network handler will preserve the outbox and expose expiry if necessary. */ }
    },45 * 60_000);
    return () => clearTimeout(timer);
  },[session,assign]);
  return { available:Boolean(init),session,login,logout };
}

export const syncLabels: Record<string,string> = {
  idle:'Синхронизировано', pending:'В очереди', syncing:'Синхронизация…', offline:'Офлайн · данные на устройстве',
  conflict:'Конфликт версий', unauthorized:'Сессия истекла', error:'Ошибка синхронизации',
};
export const authMessage = (error: unknown) => {
  const code = error instanceof CloudError ? error.code : '';
  if (['expired_init','replay','unauthorized'].includes(code)) return 'Закройте Mini App и откройте его снова из Telegram.';
  if (code === 'owner_not_allowed') return 'Для этого Telegram-аккаунта облачный доступ не включён.';
  if (code === 'auth_unconfigured') return 'Серверный вход пока не настроен.';
  return 'Не удалось связаться с сервером. Попробуйте ещё раз.';
};

export function useWorkspaceSync(store: Store, session: CloudSession | undefined, enabled: boolean, version: number | undefined,
  apply: (workspace: Workspace) => void) {
  const [status,setStatus] = useState('idle');
  const busy = useRef(false);
  const activeStore = useRef(store);
  activeStore.current = store;
  const reconcile = useCallback(async () => {
    if (!session || !enabled || busy.current) return;
    busy.current = true;
    setStatus('syncing');
    try {
      const after = await syncOnce(store,transport(session));
      if (activeStore.current === store) { apply(after); setStatus(after.cloud?.pending.length ? 'pending' : 'idle'); }
    } catch (error) {
      if (activeStore.current === store) {
        const code = error instanceof CloudError ? error.code : '';
        setStatus(['conflict','offline','unauthorized'].includes(code) ? code : 'error');
      }
    } finally { busy.current = false; }
  },[store,session,enabled,apply]);

  useEffect(() => {
    if (!enabled || version === undefined) return;
    void reconcile();
  },[enabled,version,reconcile]);

  useEffect(() => {
    if (!enabled) return;
    const retry = () => { if (document.visibilityState !== 'hidden') void reconcile(); };
    window.addEventListener('online',retry);
    window.addEventListener('focus',retry);
    const interval = setInterval(retry,30_000);
    return () => { window.removeEventListener('online',retry); window.removeEventListener('focus',retry); clearInterval(interval); };
  },[enabled,reconcile]);
  return {status,reconcile};
}

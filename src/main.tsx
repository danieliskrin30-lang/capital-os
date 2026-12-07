import '@fontsource-variable/inter';
import './ui/theme.css';
import './ui/refinement.css';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeftRight, ChartNoAxesCombined, CircleHelp, Ellipsis, House, Layers3, PanelTop, Wallet } from 'lucide-react';
import { validatePortable, viewSnapshot } from './local/data.js';
import { exportSnapshot } from './index.js';
import { telegramApp, transport } from './cloud/client.js';
import { decodeRemote, enqueue } from './cloud/sync.js';
import { authMessage, syncLabels, useTelegramCloud, useWorkspaceSync } from './cloud/ui.js';
import type { Profile } from './local/data.js';
import { repository } from './local/store.js';
import type { Workspace } from './local/store.js';
import { Analytics, Budgets, Forecast, Home } from './ui/insights.js';
import { Accounts, Operations } from './ui/operations.js';
import { Capital, Goals, Planning } from './ui/planning.js';
import { Settings } from './ui/settings.js';
import { Strategy } from './ui/intelligence.js';
import { NotificationSettings, Reports } from './ui/automation.js';
import { Sheet, Form, download } from './ui/kit.js';
import type { Context, Route } from './ui/kit.js';

const Academy = lazy(() => import('./ui/academy.js').then(m=>({default:m.Academy})));
const navigation = [
  { id:'home', label:'Главная', icon:House, pages:['home'] },
  { id:'operations', label:'Операции', icon:ArrowLeftRight, pages:['operations','accounts'] },
  { id:'analytics', label:'Аналитика', icon:ChartNoAxesCombined, pages:['analytics','budgets','forecast','reports'] },
  { id:'capital', label:'Капитал', icon:Layers3, pages:['capital','goals','planning','strategy'] },
  { id:'settings', label:'Ещё', icon:Ellipsis, pages:['settings','automation','academy'] },
] as const;
const screens = { home: Home, operations: Operations, accounts: Accounts, analytics: Analytics, budgets: Budgets, forecast: Forecast,
  capital: Capital, goals: Goals, planning: Planning, strategy: Strategy, reports: Reports, automation: NotificationSettings, academy: Academy };
function readRoute(): Route {
  const value = location.hash.slice(1);
  return value === 'settings' || Object.hasOwn(screens,value) ? value as Route : 'home';
}
function Brand() { return <span className="brand"><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><strong>CAPITAL<span> OS</span></strong></span>; }
function App() {
  const [profile, setProfile] = useState<Profile>('personal');
  const [workspace, setWorkspace] = useState<Workspace>();
  const [failure, setFailure] = useState('');
  const [page, setPage] = useState<Route>(readRoute);
  const [sheet, setSheet] = useState<{ content: ReactNode; id: number }>();
  const [toast, setToast] = useState('');
  const [load, retry] = useState(0);
  const telegram = useTelegramCloud();
  const owner = telegram.session?.owner;
  const cloudMode = Boolean(owner && profile === 'personal');
  const store = useMemo(() => owner && profile === 'personal'
    ? repository('personal',indexedDB,'capital-cloud-' + owner,true) : repository(profile),[profile,owner]);
  const syncEnabled = cloudMode && Boolean(workspace?.cloud);
  const applyCloud = useCallback((value: Workspace) => {
    setWorkspace(previous => previous?.cloud && previous.version <= value.version ? value : previous);
  },[]);
  const sync = useWorkspaceSync(store,telegram.session,syncEnabled,workspace?.version,applyCloud);
  useEffect(() => {
    let active = true;
    store.read().then(value => { if (active) setWorkspace(value); }, error => {
      if (active) setFailure(error instanceof Error ? error.message : 'Ошибка локального хранилища.');
    });
    return () => { active = false; };
  }, [store,load]);
  useEffect(() => {
    const handle = () => { setPage(readRoute()); setSheet(undefined); window.scrollTo(0,0); };
    window.addEventListener('hashchange',handle);
    return () => window.removeEventListener('hashchange',handle);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  const close = useCallback(() => setSheet(undefined), []);
  const go = (route: Route) => { close(); if (route !== page) location.hash = route; };
  const switchProfile = () => { setWorkspace(undefined); setFailure(''); setProfile(profile === 'demo' ? 'personal' : 'demo'); go('home'); };
  const data = useMemo(() => workspace && viewSnapshot(workspace.data, profile), [workspace, profile]);
  const context: Context | undefined = workspace && data ? {
    data, workspace, demo: profile === 'demo', go, close, show: content => setSheet(previous => ({ content, id: (previous?.id ?? 0) + 1 })),
    notify: setToast,
    save: async update => setWorkspace(await store.update(update, workspace.version)),
    mutate: async (patch,mode) => {
      if (cloudMode && !workspace.cloud) throw new Error('Откройте облачное пространство повторно.');
      const next = await store.update(previous => {
        const data = patch(viewSnapshot(previous.data,profile));
        validatePortable(data);
        return enqueue(previous,data,mode && previous.cloud?.revision ? 'restore' : mode ? 'import' : 'update');
      },workspace.version);
      setWorkspace(next);
      if (cloudMode) telegramApp()?.HapticFeedback?.notificationOccurred('success');
    },
  } : undefined;
  const connect = () => setSheet({id:1,content:<Form title="Облачное пространство" text="Вход через подтверждённый Telegram-аккаунт. Личные данные браузера останутся в локальном профиле."
    submit="Войти через Telegram" onSubmit={async () => {
      try { await telegram.login(); setWorkspace(undefined); close(); }
      catch (error) { throw new Error(authMessage(error)); }
    }}/>});
  const cloudDetails = () => setSheet({id:1,content:<div className="detail"><h2>Облачная синхронизация</h2>
    <p>{syncLabels[sync.status]} · В очереди {workspace?.cloud?.pending.length ?? 0}</p>
    <button className="button secondary" onClick={() => { close(); void sync.reconcile(); }}>Повторить синхронизацию</button>
    {workspace?.cloud?.revision === 0 && !workspace.cloud.pending.length && <button className="button secondary" onClick={() =>
      setSheet({id:2,content:<Form title="Перенести личные данные этого браузера?" submit="Перенести в пустое облако"
        text="Перенос доступен только в пустое облачное пространство. Для данных с другого адреса приложения используйте экспорт и восстановление JSON."
        onSubmit={async () => {
          const local = (await repository('personal').read()).data;
          if (!local.ledger.accounts.length && !local.ledger.transactions.length) throw new Error('Личное пространство на этом адресе пустое. Импортируйте экспорт с прежнего адреса.');
          setWorkspace(await store.update(previous => {
            if (previous.cloud?.revision !== 0 || previous.cloud.pending.length) throw new Error('Облачное пространство уже используется.');
            return enqueue(previous,local,'import');
          },workspace.version));
          close();
        }}/>})}>Перенести данные с этого адреса</button>}
    {workspace?.cloud?.pending.length ? <button className="button secondary" onClick={() => download('capital-os-queued.json',exportSnapshot(workspace.data))}>Скачать локальную историю</button> : null}
    {sync.status === 'conflict' && workspace && telegram.session && <button className="button danger" onClick={() => setSheet({id:2,
      content:<Form title="Загрузить облачную версию?" text="Локальная версия сначала будет скачана как JSON. Изменения на этом устройстве снимутся с очереди."
        submit="Скачать копию и загрузить облако" onSubmit={async () => {
          const remote = await transport(telegram.session!).read();
          const data = decodeRemote(remote);
          if (!data) throw new Error('Облачная версия отсутствует.');
          download('capital-os-conflict.json',exportSnapshot(workspace.data));
          setWorkspace(await store.update(previous => ({ ...previous,data,cloud:{revision:remote.revision,pending:[]} }),workspace.version));
          close();
        }}/>})}>Разрешить конфликт</button>}
    <button className="button danger" onClick={() => {
      setWorkspace(undefined); close(); void telegram.logout().catch(() => setToast('Выход выполнен на этом устройстве. Серверная сессия истечёт автоматически.'));
    }}>Выйти из облака</button></div>});
  const nav = (className: string) => <nav className={className} aria-label="Основная навигация">
    {navigation.map(({ id, label, icon: Icon, pages }) => <button key={id} aria-current={(pages as readonly string[]).includes(page) ? 'page' : undefined} onClick={() => go(id)}>
      <Icon size={21} strokeWidth={1.8}/><span>{label}</span></button>)}
  </nav>;
  const Screen = page === 'settings' ? undefined : screens[page];
  return <div className="app-shell">
    <aside className="sidebar"><button className="brand-button" onClick={() => go('home')} aria-label="CAPITAL OS · Главная"><Brand/></button>
      {nav('desktop-nav')}<div className="sidebar-footer"><span className="status-dot"/> Локальное пространство</div></aside>
    <div className="workspace"><header className="topbar"><button className="brand-button mobile-brand" onClick={() => go('home')} aria-label="CAPITAL OS · Главная"><Brand/></button>
      <span className="desktop-kicker"><PanelTop size={16}/> {profile === 'demo' ? 'Демонстрационное пространство' : 'Личное пространство'}</span>
      <div className="topbar-actions">{cloudMode ? <button className="demo-badge cloud-badge" title={syncLabels[sync.status]} aria-label={'Облако · ' + syncLabels[sync.status]} onClick={cloudDetails}><i className={'cloud-dot ' + sync.status}/>Облако</button> :
        telegram.available && !telegram.session && profile === 'personal' ? <button className="demo-badge" onClick={connect}>Войти</button> : null}{profile === 'demo' ? <button className="demo-badge" onClick={switchProfile}>Демо · выйти</button> :
        <button className="demo-badge" onClick={switchProfile}>Демо</button>}
        <button className="avatar" aria-label="Открыть настройки" onClick={() => go('settings')}>{workspace?.name?.trim().charAt(0).toUpperCase() || <Wallet size={17}/>}</button></div>
    </header>
    <main className="main" id="main">{context ? (Screen ? <Suspense fallback={<p role="status">Открываем раздел…</p>}><Screen key={page} ctx={context}/></Suspense> : <Settings ctx={context} switchProfile={switchProfile}/>) :
      <section className="panel empty">{failure ? <><CircleHelp/><h1>Хранилище недоступно</h1><p>{failure}</p><button className="button secondary" onClick={() => {setFailure('');retry(load + 1);}}>Повторить</button></> : <p role="status">Открываем пространство…</p>}</section>}</main></div>
    {nav('mobile-nav')}{sheet && <Sheet key={sheet.id} close={close}>{sheet.content}</Sheet>}
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);

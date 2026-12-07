import '@fontsource-variable/inter';
import './ui/theme.css';
import './ui/refinement.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeftRight, ChartNoAxesCombined, CircleHelp, Ellipsis, House, Layers3, PanelTop, Wallet } from 'lucide-react';
import { validatePortable, viewSnapshot } from './local/data.js';
import type { Profile } from './local/data.js';
import { repository } from './local/store.js';
import type { Workspace } from './local/store.js';
import { Analytics, Budgets, Forecast, Home } from './ui/insights.js';
import { Accounts, Operations } from './ui/operations.js';
import { Capital, Goals, Planning } from './ui/planning.js';
import { Settings } from './ui/settings.js';
import { Sheet } from './ui/kit.js';
import type { Context, Route } from './ui/kit.js';

const navigation = [
  { id:'home', label:'Главная', icon:House, pages:['home'] },
  { id:'operations', label:'Операции', icon:ArrowLeftRight, pages:['operations','accounts'] },
  { id:'analytics', label:'Аналитика', icon:ChartNoAxesCombined, pages:['analytics','budgets','forecast'] },
  { id:'capital', label:'Капитал', icon:Layers3, pages:['capital','goals','planning'] },
  { id:'settings', label:'Ещё', icon:Ellipsis, pages:['settings'] },
] as const;
const screens = { home: Home, operations: Operations, accounts: Accounts, analytics: Analytics, budgets: Budgets, forecast: Forecast,
  capital: Capital, goals: Goals, planning: Planning };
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
  const store = useMemo(() => repository(profile), [profile]);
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
    mutate: async patch => setWorkspace(await store.update(previous => {
      const next = patch(viewSnapshot(previous.data,profile));
      validatePortable(next);
      return { ...previous, data: next };
    }, workspace.version)),
  } : undefined;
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
      <div className="topbar-actions">{profile === 'demo' ? <button className="demo-badge" onClick={switchProfile}>Демо · выйти</button> :
        <button className="demo-badge" onClick={switchProfile}>Демо</button>}
        <button className="avatar" aria-label="Открыть настройки" onClick={() => go('settings')}>{workspace?.name?.trim().charAt(0).toUpperCase() || <Wallet size={17}/>}</button></div>
    </header>
    <main className="main" id="main">{context ? (Screen ? <Screen key={page} ctx={context}/> : <Settings ctx={context} switchProfile={switchProfile}/>) :
      <section className="panel empty">{failure ? <><CircleHelp/><h1>Хранилище недоступно</h1><p>{failure}</p><button className="button secondary" onClick={() => {setFailure('');retry(load + 1);}}>Повторить</button></> : <p role="status">Открываем пространство…</p>}</section>}</main></div>
    {nav('mobile-nav')}{sheet && <Sheet key={sheet.id} close={close}>{sheet.content}</Sheet>}
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);

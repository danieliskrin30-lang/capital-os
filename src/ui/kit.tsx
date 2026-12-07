import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { FinancialSnapshot } from '../index.js';
import type { Workspace } from '../local/store.js';

export type Route = 'home'|'operations'|'accounts'|'analytics'|'budgets'|'forecast'|'capital'|'goals'|'planning'|'settings'|'strategy'|'reports'|'automation'|'academy';
export type Patch = (previous: FinancialSnapshot) => FinancialSnapshot;
export type Context = {
  data: FinancialSnapshot; workspace: Workspace; demo: boolean;
  go: (page: Route) => void; show: (content: ReactNode) => void; close: () => void;
  mutate: (patch: Patch, mode?: 'restore') => Promise<void>; save: (update: (previous: Workspace) => Workspace) => Promise<void>;
  notify: (message: string) => void;
};
export function Title({ label, detail, action }: { label: string; detail?: string; action?: ReactNode }) {
  return <div className="page-title"><div><h1>{label}</h1>{detail && <p>{detail}</p>}</div>{action}</div>;
}
export function Section({ title, aside, children, className = '' }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={'panel ' + className}>{(title || aside) && <div className="panel-heading"><h2>{title}</h2>{aside}</div>}{children}</section>;
}
export function IconBox({ icon: Icon, tone = '' }: { icon: LucideIcon; tone?: string }) {
  return <span className={'icon-box ' + tone} aria-hidden="true"><Icon size={19} strokeWidth={1.8}/></span>;
}
export function Empty({ icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  return <div className="empty"><IconBox icon={icon}/><strong>{title}</strong>{text && <p>{text}</p>}{action}</div>;
}
export function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button className="link-button" onClick={onClick}>{children}<ChevronRight size={16}/></button>;
}
export function Row({ icon, title, detail, right, onClick, tone }: {
  icon: LucideIcon; title: string; detail?: ReactNode; right?: ReactNode; onClick?: () => void; tone?: string;
}) {
  const content = <><IconBox icon={icon} tone={tone}/><span className="row-copy"><strong>{title}</strong>{detail && <span>{detail}</span>}</span><span className="row-end">{right}{onClick && <ChevronRight size={16}/>}</span></>;
  return onClick ? <button className="data-row interactive" onClick={onClick}>{content}</button> : <div className="data-row">{content}</div>;
}
export function Meter({ value, warning = false, label, state }: { value: number; warning?: boolean; label: string; state?: 'near' | 'full' | 'over' }) {
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, Math.max(0, value)))} className={'meter ' + (state ?? (warning ? 'warning' : ''))}>
    <span style={{ width: Math.min(100, Math.max(0, value)) + '%' }}/></div>;
}
export function percentage(value: { numerator: bigint; denominator: bigint } | undefined) {
  return value ? Number(value.numerator * 1000n / value.denominator) / 10 : 0;
}
export function Tabs<T extends string | number>({ items, value, pick, label }: {
  items: readonly { id: T; label: string }[]; value: T; pick: (id: T) => void; label: string;
}) {
  return <div className="segmented" role="group" aria-label={label}>{items.map(item =>
    <button type="button" key={item.id} aria-pressed={value === item.id} onClick={() => pick(item.id)}>{item.label}</button>)}</div>;
}
export function Sheet({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    document.body.classList.add('modal-open');
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport || viewport.scale !== 1) {
        dialog.style.removeProperty('--sheet-viewport');
        dialog.style.removeProperty('--sheet-keyboard');
        return;
      }
      dialog.style.setProperty('--sheet-viewport', viewport.height + 'px');
      dialog.style.setProperty('--sheet-keyboard', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px');
    };
    fit();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      dialog.close();
      document.body.classList.remove('modal-open');
    };
  }, []);
  return <dialog ref={ref} aria-label="Действие CAPITAL OS" id={title} onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="sheet"><div className="sheet-close"><button className="icon-button" aria-label="Закрыть" onClick={close}><X size={20}/></button></div>{children}</div>
  </dialog>;
}
export function Form({ title, text, children, submit, onSubmit }: {
  title: string; text?: string; children?: ReactNode; submit?: string; onSubmit: (data: FormData) => void | Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try { await onSubmit(new FormData(event.currentTarget)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Действие не выполнено.'); }
    finally { busy.current = false; setPending(false); }
  }
  return <form className="form" onSubmit={handle}><h2>{title}</h2>{text && <p>{text}</p>}{children}
    {error && <p className="alert danger" role="alert">{error}</p>}
    <button className="button primary" disabled={pending}>{pending ? 'Сохранение…' : submit ?? 'Сохранить'}</button>
  </form>;
}
export const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
export const option = (id: string, name: string) => <option key={id} value={id}>{name}</option>;
export function Field({ title, children }: { title: string; children: ReactNode }) { return <label className="field"><span>{title}</span>{children}</label>; }
export function fileText(file: FormDataEntryValue | null, limit = 100_000_000) {
  if (!(file instanceof File) || !file.size) throw new Error('Выберите файл.');
  if (file.size > limit) throw new Error('Файл слишком большой.');
  return file.text();
}
export function download(name: string, data: string, mime = 'application/json') {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const element = document.createElement('a');
  element.href = url; element.download = name; element.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

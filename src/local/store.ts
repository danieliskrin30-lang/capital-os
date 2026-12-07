import { empty, synthetic } from './data.js';
import type { Profile } from './data.js';
import type { FinancialSnapshot } from '../index.js';
import type { OutboxItem } from '../cloud/sync.js';
export type GoalCover = { type: 'theme'; theme: 'dawn' | 'lake' } | { type: 'local'; url: string };

export type Workspace = { version: number; name: string; data: FinancialSnapshot; goalCovers?: Record<string, GoalCover | null>; cloud?: { revision:number; pending:readonly OutboxItem[] } };
export function repository(profile: Profile, factory: IDBFactory = indexedDB, prefix = 'capital-os', cloud = false) {
  const initial = (): Workspace => ({ version: 0, name: '', data: profile === 'demo' ? synthetic() : empty(), ...(cloud ? {cloud:{revision:0,pending:[]}} : {}) });
  function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = factory.open(prefix + '-' + profile, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('workspace');
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Закройте другие вкладки CAPITAL OS и повторите попытку.'));
      request.onsuccess = () => resolve(request.result);
    });
  }

  async function access(update?: (value: Workspace) => Workspace, expected?: number): Promise<Workspace> {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('workspace', 'readwrite');
        const store = transaction.objectStore('workspace');
        const read = store.get('current');
        let result: Workspace;
        let failure: unknown;
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Запись прервана.'));
        read.onsuccess = () => {
          try {
            const existing: Workspace = read.result ?? initial();
            if (expected !== undefined && expected !== existing.version) throw new Error('Данные изменились в другой вкладке. Обновите список и попробуйте снова.');
            result = update ? { ...update(existing), version: existing.version + 1 } : existing;
            if (update || !read.result) store.put(result, 'current');
          } catch (error) { failure = error; transaction.abort(); }
        };
      });
    } finally { db.close(); }
  }

  return { read: () => access(), update: (fn: (value: Workspace) => Workspace, expected: number) => access(fn, expected) };
}

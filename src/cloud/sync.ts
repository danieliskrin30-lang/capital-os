import { exportSnapshot, restoreSnapshot } from '../index.js';
import type { FinancialSnapshot } from '../index.js';
import type { Workspace } from '../local/store.js';

export type SyncMode = 'update' | 'import' | 'restore';
export interface OutboxItem { id: string; expected: number; mode: SyncMode; document: unknown }
type Remote = { revision: number; document: unknown };
type Writer = { read: () => Promise<Workspace>; update: (fn: (state: Workspace) => Workspace, version: number) => Promise<Workspace> };
export interface SyncTransport {
  read(): Promise<Remote>;
  write(item: OutboxItem): Promise<{ revision: number }>;
}
export class CloudError extends Error {
  constructor(readonly code: string) { super(code); }
}

export function enqueue(work: Workspace, data: FinancialSnapshot, mode: SyncMode = 'update', id: string = crypto.randomUUID()): Workspace {
  const cloud = work.cloud;
  if (!cloud) return {...work,data};
  const pending = cloud.pending;
  const document = JSON.parse(exportSnapshot(data)) as unknown;
  if (JSON.stringify(document).length > 1_100_000) throw new Error('Облачный снимок слишком большой. Сохраните резервную копию.');
  const last = pending.at(-1);
  return { ...work,data,cloud:{ ...cloud,pending:[...pending,{ id,expected:last ? last.expected+1 : cloud.revision,mode,document }] } };
}

export function decodeRemote(remote: Remote) {
  if (!Number.isInteger(remote.revision) || remote.revision < 0) throw new CloudError('invalid_remote');
  return remote.document === null ? undefined : restoreSnapshot(JSON.stringify(remote.document));
}

export async function syncOnce(store: Writer, transport: SyncTransport): Promise<Workspace> {
  let current = await store.read();
  if (!current.cloud) throw new CloudError('missing_owner');
  let head = current.cloud.pending[0];
  while (head) {
    const sent = head;
    const acknowledged = await transport.write(sent);
    if (acknowledged.revision !== sent.expected + 1) throw new CloudError('invalid_remote');
    for (let attempt = 0; ; attempt += 1) {
      current = await store.read();
      if (current.cloud?.pending[0]?.id !== sent.id) break;
      try {
        current = await store.update(state => ({...state,cloud:{revision:acknowledged.revision,pending:state.cloud!.pending.slice(1)}}),current.version);
        break;
      } catch (error) {
        if (attempt === 3 || (await store.read()).version === current.version) throw error;
      }
    }
    head = current.cloud?.pending[0];
  }
  const remote = await transport.read();
  const next = decodeRemote(remote);
  if (remote.revision < current.cloud!.revision) throw new CloudError('invalid_remote');
  if (next && remote.revision > current.cloud!.revision) {
    try { return await store.update(state => ({...state,data:next,cloud:{revision:remote.revision,pending:[]}}),current.version); }
    catch (error) {
      const latest = await store.read();
      if (latest.version !== current.version) return latest;
      throw error;
    }
  }
  return current;
}

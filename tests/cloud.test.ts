import { IDBFactory } from 'fake-indexeddb';
import { expect,it } from 'vitest';
import { capitalApi } from '../src/cloud/api.js';
import { hmac,telegramIdentity } from '../src/cloud/auth.js';
import { CloudError,enqueue,syncOnce } from '../src/cloud/sync.js';
import { validateTransition } from '../src/cloud/validation.js';
import type { SyncTransport } from '../src/cloud/sync.js';
import { exportSnapshot } from '../src/index.js';
import { repository } from '../src/local/store.js';
import { opening,post,snapshot } from './fixtures.js';

const now=1_798_000_000, key='test-token-for-local-tests';
const allowed=new Set(['1024']);
const encoder=new TextEncoder();
async function proof(id=1024, t=now) {
  const doc = new URLSearchParams({auth_date:String(t),query_id:'local-test',user:JSON.stringify({id})});
  const signed = [...doc].map(([name,value])=>name+'='+value).join('\n');
  doc.set('hash',Buffer.from(await hmac(await hmac(encoder.encode('WebAppData'),key),signed)).toString('hex'));
  return doc.toString();
}
it('verifies a signed identity, enforcing freshness, uniqueness and the owner allowlist',async () => {
  const signed = await proof();
  await expect(telegramIdentity(signed,key,now,allowed)).resolves.toMatchObject({id:'1024'});
  await expect(telegramIdentity(await proof(1025),key,now,allowed)).rejects.toThrow('owner_not_allowed');
  await expect(telegramIdentity(await proof(1024,now-301),key,now,allowed)).rejects.toThrow('expired_init');
  await expect(telegramIdentity(signed+'&user=%7B%7D',key,now,allowed)).rejects.toThrow('invalid_init');
  await expect(telegramIdentity(signed.replace('1024','1025'),key,now,allowed)).rejects.toThrow('invalid_init');
});

it('rejects unauthenticated reads and disallowed origins, and sends only the validated identity to the database',async () => {
  const calls: unknown[] = [];
  const api = capitalApi({
    origin:'https://example.test',botToken:key,ownerIds:allowed,now:()=>now,
    rpc:async (name,body) => { calls.push([name,body]); return {owner:'server-owner'}; },
  });
  const request = (body:unknown,origin='https://example.test') => new Request('https://api.example.test/capital-api',{
    method:'POST',headers:{ origin,'content-type':'application/json' },body:JSON.stringify(body),
  });
  const signed = await proof();
  expect((await api(request({action:'read'}))).status).toBe(401);
  expect((await api(request({action:'session',initData:signed},'https://other.test'))).status).toBe(403);
  expect((await api(request({action:'session',initData:signed.replace('1024','2048')}))).status).toBe(401);
  expect(calls).toEqual([]);
  expect((await api(request({action:'session',initData:signed,owner:'forged'}))).status).toBe(200);
  expect(calls).toMatchObject([['capital_begin',{verified_id:'1024'}]]);
});

it('keeps confirmed revisions immutable and validates imported records with the same financial engine', () => {
  const ledger = opening();
  const next = post(ledger,'income',{kind:'income',accountId:'bank',date:'2026-01-01',amount:700n,incomeKind:'earned'});
  const before = JSON.parse(exportSnapshot(snapshot(ledger)));
  const after = JSON.parse(exportSnapshot(snapshot(next)));
  expect(validateTransition(after,before,'update')).toEqual(after);
  const changed = structuredClone(after);
  changed.snapshot.ledger.transactions[0].revisions[0].operation.amount = '999';
  expect(() => validateTransition(changed,before,'update')).toThrow('history_conflict');
  expect(() => validateTransition(after,before,'import')).toThrow('cloud_not_empty');
  expect(() => validateTransition(after,null,'restore')).toThrow('cloud_empty');
});

it('keeps the original command after ambiguous delivery and syncs it once on reconnection',async () => {
  const repo = repository('personal',new IDBFactory(),'cloud-a',true);
  const initial = await repo.read();
  const fixed = '12345678-aaaa-4bbb-8ccc-123456789012';
  await repo.update(state=>enqueue(state,snapshot(opening()),'import',fixed),initial.version);
  let document: unknown = null;
  const sent: string[] = [];
  let revision = 0;
  const transport: SyncTransport = {
    read:async () => ({revision,document}),
    write:async item => {
      sent.push(item.id);
      if (revision === 0) {
        revision++;
        document = item.document;
        throw new CloudError('offline');
      }
      return {revision};
    },
  };
  await expect(syncOnce(repo,transport)).rejects.toThrow('offline');
  expect((await repo.read()).cloud?.pending[0]?.id).toBe(fixed);
  expect((await syncOnce(repo,transport)).cloud).toEqual({revision:1,pending:[]});
  expect(sent).toEqual([fixed,fixed]);
});

it('leaves conflicting local changes intact and restores cloud state on a fresh device',async () => {
  const first = repository('personal',new IDBFactory(),'cloud-a',true);
  const fresh = repository('personal',new IDBFactory(),'cloud-a',true);
  const initial = await first.read();
  const document = JSON.parse(exportSnapshot(snapshot(opening())));
  const transport: SyncTransport = { read:async()=>({revision:1,document}),write:async()=>{throw new CloudError('conflict');} };
  await first.update(state=>enqueue(state,snapshot(opening(10_000)),'import'),initial.version);
  await expect(syncOnce(first,transport)).rejects.toThrow('conflict');
  expect((await first.read()).cloud?.pending).toHaveLength(1);
  expect((await syncOnce(fresh,transport)).cloud?.revision).toBe(1);
  expect((await fresh.read()).data.ledger.transactions).toHaveLength(1);
});

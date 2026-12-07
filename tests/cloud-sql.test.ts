import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { expect,it } from 'vitest';
import { exportSnapshot } from '../src/index.js';
import { opening,snapshot } from './fixtures.js';

it('executes migrations, scopes finance rows, and atomically rejects stale writes and reused command IDs',async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261207090000_capital_workspace.sql',import.meta.url),'utf8'));
    await db.exec('set role anon');
    await expect(db.query('select public.capital_read($1)', ['a'.repeat(64)])).rejects.toThrow(/permission denied/u);
    await db.exec('reset role; set role service_role');
    const call = async (sql: string,params: unknown[]) => (await db.query<{ result: Record<string,unknown> }>(sql,params)).rows[0]?.result;
    const a = 'a'.repeat(64), b = 'b'.repeat(64), proof = 'c'.repeat(64);
    const id = '12345678-aaaa-4bbb-8ccc-123456789012';
    const before = await call('select public.capital_begin($1,$2,$3) as result',['100',proof,a]);
    expect(before?.owner).toBeTruthy();
    expect(await call('select public.capital_begin($1,$2,$3) as result',['100',proof,b])).toEqual({error:'replay'});
    expect(await call('select public.capital_begin($1,$2,$3) as result',['101','d'.repeat(64),b])).toHaveProperty('owner');
    const doc = exportSnapshot(snapshot(opening()));
    const params = [a,0,id,'1'.repeat(64),doc,false];
    const write = 'select public.capital_write($1,$2,$3,$4,$5,$6) as result';
    expect(await call(write,params)).toEqual({revision:1,replayed:false});
    expect(await call(write,params)).toEqual({revision:1,replayed:true});
    expect(await call(write,[a,0,id,'2'.repeat(64),doc,false])).toEqual({error:'reused_command'});
    expect(await call(write,[a,0,'12345679-aaaa-4bbb-8ccc-123456789012','2'.repeat(64),doc,false])).toEqual({error:'conflict',revision:1});
    expect(await call('select public.capital_read($1) as result',[b])).toEqual({revision:0,document:null});
    expect(await call('select public.capital_read($1) as result',[a])).toMatchObject({revision:1});
    expect(await call('select public.capital_read($1) as result',['0'.repeat(64)])).toEqual({error:'unauthorized'});
    await db.exec('reset role; set role capital_rpc');
    expect((await db.query('select * from capital_private.workspaces')).rows).toHaveLength(0);
    await db.query('select set_config($1,$2,false)',['capital.owner',before!.owner]);
    expect((await db.query('select * from capital_private.workspaces')).rows).toHaveLength(1);
    expect((await db.query('select * from capital_private.operation_versions')).rows).toHaveLength(1);
  } finally { await db.close(); }
},15_000);

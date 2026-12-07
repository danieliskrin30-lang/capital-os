import { constantEqual, digest, newSession, telegramIdentity } from './auth.js';
import { stableJson, validateTransition } from './validation.js';

type Rpc = (name: string, data: Record<string,unknown>) => Promise<Record<string,unknown>>;
export interface ApiOptions {
  origin: string;
  botToken?: string;
  ownerIds: ReadonlySet<string>;
  rpc: Rpc;
  now?: () => number;
  webhookSecret?: string;
  botReply?: (id: number) => Promise<void>;
  botUpdate?: (value:unknown) => Promise<void>;
  notificationTick?: (secret:string) => Promise<unknown>;
}
const sessionPattern = /^[a-f0-9]{64}$/u;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maxBody = 5_000_000;

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('invalid_request');
  const decoder = new TextDecoder('utf-8',{ fatal:true });
  let count = 0;
  let content = '';
  for (;;) {
    const { value,done } = await reader.read();
    if (done) break;
    count += value.byteLength;
    if (count > maxBody) { await reader.cancel(); throw new Error('too_large'); }
    content += decoder.decode(value,{ stream:true });
  }
  return JSON.parse(content + decoder.decode()) as Record<string,unknown>;
}

export function capitalApi(options: ApiOptions) {
  return async (request: Request) => {
    const headers = new Headers({ 'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin' });
    const origin = request.headers.get('origin');
    const reply = (body: unknown,status = 200) => new Response(JSON.stringify(body),{status,headers});
    const url = new URL(request.url);
    if (url.pathname.endsWith('/notifications')) {
      if (request.method!=='POST'||!options.notificationTick) return reply({error:'unauthorized'},401);
      try {
        const result=await options.notificationTick(request.headers.get('x-capital-cron')??'');
        return result===undefined?reply({error:'unauthorized'},401):reply(result);
      }catch{return reply({error:'scheduler_failed'},503);}
    }
    if (url.pathname.endsWith('/telegram')) {
      if (request.method !== 'POST' || !options.webhookSecret ||
        !constantEqual(request.headers.get('x-telegram-bot-api-secret-token') ?? '',options.webhookSecret)) return reply({error:'unauthorized'},401);
      try {
        const body = await readBody(request) as { message?: { text?: string; chat?: { id: number; type: string }; from?: { id: number } } };
        if(options.botUpdate){await options.botUpdate(body);return reply({ok:true});}
        const message = body.message;
        if (message?.chat?.type === 'private' && message.from?.id === message.chat.id &&
          options.ownerIds.has(String(message.chat.id)) && /^\/start(?:\s|$)/u.test(message.text ?? '')) await options.botReply?.(message.chat.id);
        return reply({ok:true});
      } catch { return reply({error:'webhook_failed'},503); }
    }
    if (origin && origin !== options.origin) return reply({error:'origin'},403);
    if (origin === options.origin) {
      headers.set('Access-Control-Allow-Origin',origin);
      headers.set('Access-Control-Allow-Headers','content-type, apikey, x-capital-session');
      headers.set('Access-Control-Allow-Methods','POST, OPTIONS');
      headers.set('Access-Control-Max-Age','600');
    }
    if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
    if (request.method !== 'POST') return reply({error:'method'},405);
    try {
      const body = await readBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({error:'invalid_request'},400);
      if (body.action === 'session') {
        if (!options.botToken || !options.ownerIds.size) return reply({error:'auth_unconfigured'},503);
        if (typeof body.initData !== 'string') return reply({error:'invalid_init'},401);
        let proof;
        try { proof = await telegramIdentity(body.initData,options.botToken,options.now?.() ?? Math.floor(Date.now()/1000),options.ownerIds); }
        catch (error) { return reply({error:error instanceof Error ? error.message : 'invalid_init'},401); }
        const token = newSession();
        const session = await options.rpc('capital_begin',{verified_id:proof.id,telegram_digest:proof.proof,session_digest:await digest(token)});
        return session.error ? reply(session,409) : reply({owner:session.owner,token});
      }
      const token = request.headers.get('x-capital-session') ?? '';
      if (!sessionPattern.test(token)) return reply({error:'unauthorized'},401);
      const identity = {session_digest:await digest(token)};
      if (body.action === 'refresh') {
        const replacement = newSession();
        const session = await options.rpc('capital_rotate',{...identity,replacement:await digest(replacement)});
        return session.error ? reply(session,401) : reply({owner:session.owner,token:replacement});
      }
      if (body.action === 'logout') return reply(await options.rpc('capital_end',identity));
      if (body.action === 'read') {
        const snapshot = await options.rpc('capital_read',identity);
        return reply(snapshot,snapshot.error ? 401 : 200);
      }
      if (body.action !== 'write' || typeof body.id !== 'string' || !uuid.test(body.id) ||
        typeof body.expected !== 'number' || !Number.isInteger(body.expected) || body.expected < 0 || body.expected > 2_147_483_646 ||
        (body.mode !== 'update' && body.mode !== 'import' && body.mode !== 'restore')) return reply({error:'invalid_request'},400);
      const requestKey = { request_id:body.id, request_digest:await digest(stableJson([body.expected,body.mode,body.document])) };
      const receipt = await options.rpc('capital_receipt',{...identity,...requestKey});
      if (!receipt.miss) return reply(receipt,receipt.error === 'unauthorized' ? 401 : receipt.error ? 409 : 200);
      const previous = await options.rpc('capital_read',identity);
      if (previous.error) return reply(previous,401);
      if (previous.revision !== body.expected) {
        const committed = await options.rpc('capital_receipt',{...identity,...requestKey});
        if (!committed.miss) return reply(committed,committed.error === 'unauthorized' ? 401 : committed.error ? 409 : 200);
        return reply({ error:'conflict',revision:previous.revision },409);
      }
      let document;
      try { document = validateTransition(body.document,previous.document,body.mode); }
      catch { return reply({error:'invalid_transition'},422); }
      const result = await options.rpc('capital_write',{ ...identity,...requestKey,expected_revision:body.expected,
        reset_history:body.mode === 'restore',next_document:document });
      return reply(result,result.error === 'unauthorized' ? 401 : result.error ? 409 : 200);
    } catch (error) {
      if (error instanceof SyntaxError) return reply({error:'invalid_request'},400);
      if (error instanceof Error && error.message === 'too_large') return reply({error:'too_large'},413);
      return reply({error:'temporarily_unavailable'},503);
    }
  };
}

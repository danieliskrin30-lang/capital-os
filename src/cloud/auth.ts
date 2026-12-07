const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2,'0')).join('');

export async function digest(value: string) {
  return hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
}
export async function hmac(key: Uint8Array<ArrayBuffer>, text: string) {
  const material = await crypto.subtle.importKey('raw',key,{ name:'HMAC',hash:'SHA-256' },false,['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC',material,encoder.encode(text)));
}

export function constantEqual(a: string,b: string) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return mismatch === 0;
}

export async function telegramIdentity(initData: string, botToken: string, nowSeconds: number, allowlist: ReadonlySet<string>) {
  if (!botToken || !initData || initData.length > 16_384) throw new Error('invalid_init');
  const entries = [...new URLSearchParams(initData)];
  if (new Set(entries.map(([name]) => name)).size !== entries.length) throw new Error('invalid_init');
  const fields = new Map(entries);
  const received = fields.get('hash');
  const timestamp = fields.get('auth_date');
  if (!received || !/^[a-f0-9]{64}$/u.test(received) || !timestamp || !/^\d{1,12}$/u.test(timestamp)) throw new Error('invalid_init');
  const age = nowSeconds - Number(timestamp);
  if (!Number.isFinite(age) || age > 300 || age < -30) throw new Error('expired_init');
  const canonical = entries.filter(([name]) => name !== 'hash').sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name,value]) => name + '=' + value).join('\n');
  const secret = await hmac(encoder.encode('WebAppData'),botToken);
  const computed = hex((await hmac(secret,canonical)).buffer);
  if (!constantEqual(computed,received)) throw new Error('invalid_init');
  let user: { id?: unknown };
  try { user = JSON.parse(fields.get('user') ?? 'null') ?? {}; } catch { throw new Error('invalid_init'); }
  if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0) throw new Error('invalid_init');
  const id = String(user.id);
  if (!allowlist.has(id)) throw new Error('owner_not_allowed');
  return { id, proof: received };
}

export function newSession() {
  return hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
}

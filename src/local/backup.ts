import { exportSnapshot, restoreSnapshot } from '../index.js';
import type { FinancialSnapshot } from '../index.js';

const iterations = 600_000;
const magic = 'CAPITAL-OS-1 ';
const encoder = new TextEncoder();
function hex(bytes: Uint8Array) { return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join(''); }
function unhex(input: unknown, length?: number) {
  if (typeof input !== 'string' || !/^(?:[0-9a-f]{2})+$/u.test(input) || (length && input.length !== length * 2)) throw new Error('Повреждённый файл копии.');
  return Uint8Array.from(input.match(/../gu)!, value => parseInt(value, 16));
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 8) throw new Error('Пароль копии должен содержать не менее 8 символов.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptBackup(snapshot: FinancialSnapshot, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(magic) },
    await key(password, salt), encoder.encode(exportSnapshot(snapshot)));
  return magic + JSON.stringify({ salt: hex(salt), iv: hex(iv), payload: hex(new Uint8Array(cipher)) });
}
export async function decryptBackup(source: string, password: string) {
  if (!source.startsWith(magic) || source.length > 100_000_000) throw new Error('Неподдерживаемый файл копии.');
  let plaintext: ArrayBuffer;
  try {
    const envelope = JSON.parse(source.slice(magic.length));
    const salt = unhex(envelope.salt, 16);
    const iv = unhex(envelope.iv, 12);
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(magic) },
      await key(password, salt), unhex(envelope.payload));
  } catch { throw new Error('Пароль неверный или файл копии повреждён.'); }
  return restoreSnapshot(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
}

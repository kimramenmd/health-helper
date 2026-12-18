// Синхронизация: зашифрованная копия моих данных лежит на сайте (data.enc.json), телефон сам её забирает.
// Шифр — AES-GCM 256, ключ из кода через PBKDF2 (SHA-256, 310 000 повторов). Без кода файл не прочитать.
// Работает и в браузере, и в Node 20+ (globalThis.crypto.subtle): файл для сайта делает scripts/make_sync.mjs.
import { cleanSeedUpdated } from './db.js';
import { b64ToBytes, bufToB64 } from './store.js';

export const SYNC_APP = 'zdorovie-sync'; // метка файла
export const SYNC_FILE = 'data.enc.json'; // имя файла на сайте
export const CODE_KEY = 'zdorovie-sync-code'; // где в телефоне лежит код
const ITER = 310000;
const MAX_ITER = 5000000; // защита от файла, который заставит телефон считать вечно

const subtle = () => globalThis.crypto.subtle;
const utf8 = new TextEncoder();

/** Код как его сравниваем: без пробелов и чёрточек, маленькими буквами. «AB12-cd34 ef56» → «ab12cd34ef56». */
export function normCode(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s\-‐‑‒–—]/g, '');
}

function random(n) {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

async function deriveKey(code, salt, iter) {
  const base = await subtle().importKey('raw', utf8.encode(code), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Зашифровать данные (формат data/personal.json) кодом. Возвращает объект файла data.enc.json. */
export async function encryptSeed(obj, code, { updated = new Date().toISOString() } = {}) {
  const c = normCode(code);
  if (!c) throw new Error('Нет кода');
  if (!cleanSeedUpdated(updated)) throw new Error('updated — нужно время в формате ISO');
  const salt = random(16);
  const iv = random(12);
  const key = await deriveKey(c, salt, ITER);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, utf8.encode(JSON.stringify(obj)));
  return {
    app: SYNC_APP,
    v: 1,
    updated: String(updated),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iter: ITER, salt: bufToB64(salt) },
    iv: bufToB64(iv),
    ct: bufToB64(ct),
  };
}

/** Проверить, что это наш файл, и достать из него соль, iv и шифр. Иначе — понятная ошибка. */
function parts(file) {
  const bad = () => { throw new Error('Файл синхронизации повреждён'); };
  if (!file || typeof file !== 'object' || file.app !== SYNC_APP) throw new Error('Это не файл синхронизации');
  if (file.v !== 1) throw new Error('Файл сделан более новой версией приложения — обновите страницу');
  const k = file.kdf;
  if (!k || k.name !== 'PBKDF2' || k.hash !== 'SHA-256' || !Number.isInteger(k.iter) || k.iter < 100000
    || k.iter > MAX_ITER || !cleanSeedUpdated(file.updated)) bad();
  for (const x of [k.salt, file.iv, file.ct]) if (typeof x !== 'string' || !x) bad();
  let salt;
  let iv;
  let ct;
  try {
    salt = b64ToBytes(k.salt);
    iv = b64ToBytes(file.iv);
    ct = b64ToBytes(file.ct);
  } catch {
    bad();
  }
  if (salt.length < 8 || iv.length !== 12 || ct.length < 17) bad();
  return { salt, iv, ct, iter: k.iter };
}

/** Расшифровать файл data.enc.json кодом → данные. Неверный код — ошибка «Код не подошёл» (e.badCode = true). */
export async function decryptSeed(file, code) {
  const { salt, iv, ct, iter } = parts(file);
  const c = normCode(code);
  let plain;
  try {
    if (!c) throw new Error('нет кода');
    plain = await subtle().decrypt({ name: 'AES-GCM', iv }, await deriveKey(c, salt, iter), ct);
  } catch {
    const e = new Error('Код не подошёл');
    e.badCode = true;
    throw e;
  }
  return JSON.parse(new TextDecoder().decode(plain));
}

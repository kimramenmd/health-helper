// Хранение в телефоне. Состояние (назначения, курсы, визиты, результаты, шаги, описи документов, таблетки) —
// JSON в localStorage с версией схемы. Сами файлы документов — в IndexedDB (байты + тип).
// Копия — один JSON: состояние + файлы в base64, из неё восстанавливается всё.
import * as db from './db.js';
import { takeSlot } from './meds.js';

export const KEY = 'zdorovie-state';
export const APP = 'zdorovie-pwa'; // метка файла копии
const IDB_NAME = 'zdorovie-files';
const IDB_STORE = 'files';

// ---------- состояние ----------

function newSalt() {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(36).padStart(2, '0')).join('').slice(0, 12);
}

function withSalt(state) {
  if (!state.salt) state.salt = newSalt();
  return state;
}

const BROKEN = `${KEY}-broken-`;

/** Отложенные повреждённые копии, самая свежая — первой. */
export function brokenKeys(storage = globalThis.localStorage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(BROKEN) && /^\d+$/.test(k.slice(BROKEN.length))) out.push(k);
  }
  return out.sort((a, b) => Number(b.slice(BROKEN.length)) - Number(a.slice(BROKEN.length)));
}

/** Прочитать состояние. Повреждённые данные не затираем: откладываем под отдельным ключом (и никогда не удаляем).
 *  Данных нет, но есть отложенная копия — пробуем прочитать самую свежую текущей версией приложения
 *  (вдруг её не читала старая версия): прочиталась — возвращаем её, recovered: true. */
export function load(storage = globalThis.localStorage) {
  const text = storage.getItem(KEY);
  if (!text) {
    const [newest] = brokenKeys(storage);
    if (newest) {
      try {
        const state = withSalt(db.normalizeState(JSON.parse(storage.getItem(newest))));
        save(state, storage);
        return { state, error: null, recovered: true };
      } catch { /* не читается и сейчас — копия остаётся лежать */ }
    }
    return { state: withSalt(db.emptyState()), error: null, recovered: false };
  }
  try {
    return { state: withSalt(db.normalizeState(JSON.parse(text))), error: null, recovered: false };
  } catch (e) {
    const msg = `Сохранённые данные не прочитались (${e.message}).`;
    try {
      storage.setItem(`${BROKEN}${Date.now()}`, text);
    } catch {
      // Отложить не получилось (места нет) — оставляем данные под основным ключом, ничего не теряем.
      return { state: withSalt(db.emptyState()), error: `${msg} Они остались в телефоне, восстановите из копии.`, recovered: false };
    }
    storage.removeItem(KEY);
    return { state: withSalt(db.emptyState()), error: `${msg} Восстановите из копии.`, recovered: false };
  }
}

export function save(state, storage = globalThis.localStorage) {
  try {
    storage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    throw new Error(`Не получилось сохранить в телефоне: ${e.message}`);
  }
}

/** «Загрузить мои данные»: назначения из файла формата seed.from_dict. Документы «Карты» остаются.
 *  Таблетки (meds) и время приёмов (med_slots) заменяются, только если они есть в файле. */
export function importSeed(current, data) {
  const next = db.emptyState();
  next.documents = current.documents;
  next.salt = current.salt;
  const has = (k) => Boolean(data && typeof data === 'object' && k in data);
  if (!has('meds')) {
    next.meds = current.meds || [];
    next.med_log = current.med_log || {};
  }
  if (!has('med_slots')) next.med_slots = current.med_slots || next.med_slots;
  db.loadSeed(next, data);
  return next;
}

/** Данные с сайта (синхронизация): как importSeed, но отметки «выпил» (med_log), документы «Карты» и метка
 *  установки остаются из телефона. updated — когда сделан файл на сайте: по ней видно, что уже загружено. */
export function applySync(current, data, updated) {
  const next = importSeed(current, data);
  next.med_log = current.med_log || {};
  // Отметки «выпил», которые владелец назвал Claude: [{date, slot, part, at}]. Уже отмеченное в телефоне — не трогаем.
  for (const t of Array.isArray(data && data.taken) ? data.taken : []) {
    try { takeSlot(next, t.date, t.slot, t.part, String(t.at || `${t.date}T00:00:00`)); } catch { /* приёма нет — пропускаем */ }
  }
  next.seed_updated = db.cleanSeedUpdated(updated);
  return next;
}

// ---------- файлы документов (IndexedDB) ----------

let idbPromise = null;

function idb() {
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(IDB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(IDB_STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { idbPromise = null; reject(r.error); };
    });
  }
  return idbPromise;
}

function tx(mode, fn) {
  return idb().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(IDB_STORE, mode);
    const req = fn(t.objectStore(IDB_STORE));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Запись файла прервана'));
  }));
}

// Храним байты (ArrayBuffer) и тип, а не Blob: так надёжнее в Safari.
export const putFile = (id, type, data) => tx('readwrite', (s) => s.put({ type, data }, id));
export const getFile = (id) => tx('readonly', (s) => s.get(id));
export const deleteFile = (id) => tx('readwrite', (s) => s.delete(id));
export const fileKeys = () => tx('readonly', (s) => s.getAllKeys());

export async function fileBlob(id) {
  const f = await getFile(id);
  return f ? new Blob([f.data], { type: f.type || 'application/octet-stream' }) : null;
}

export async function sha256(buf) {
  const h = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- копия ----------

export function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function b64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Текст копии. files — [{id, type, data: ArrayBuffer}]. */
export function backupText(state, files, savedAt = new Date()) {
  return JSON.stringify({
    app: APP,
    schema: db.SCHEMA,
    saved_at: savedAt.toISOString(),
    state,
    files: files.map((f) => ({ id: f.id, type: f.type || '', base64: bufToB64(f.data) })),
  });
}

export const isBackup = (obj) => Boolean(obj && typeof obj === 'object' && obj.app === APP);

/** Разобрать и проверить копию. Возвращает {state, files: [{id, type, data: Uint8Array}], savedAt}. */
export function parseBackup(obj) {
  if (!isBackup(obj)) throw new Error('Это не файл копии приложения');
  const state = db.normalizeState(obj.state);
  const ids = new Set(state.documents.map((d) => d.id));
  const files = (Array.isArray(obj.files) ? obj.files : []).map((f) => {
    if (!f || !Number.isInteger(f.id) || !ids.has(f.id) || typeof f.base64 !== 'string') {
      throw new Error('В копии повреждён файл документа');
    }
    return { id: f.id, type: String(f.type || ''), data: b64ToBytes(f.base64) };
  });
  return { state, files, savedAt: typeof obj.saved_at === 'string' ? obj.saved_at : '' };
}

/** Собрать копию из телефона: состояние + все файлы. */
export async function makeBackup(state) {
  const files = [];
  for (const d of state.documents) {
    const f = await getFile(d.id);
    if (f) files.push({ id: d.id, type: f.type, data: f.data });
  }
  return backupText(state, files);
}

/** Восстановить: сначала файлы, потом состояние, затем убрать файлы, которых в копии нет. */
export async function restoreBackup(parsed, storage = globalThis.localStorage) {
  for (const f of parsed.files) {
    await putFile(f.id, f.type, f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength));
  }
  const state = withSalt(parsed.state);
  save(state, storage);
  const keep = new Set(parsed.files.map((f) => f.id));
  for (const k of await fileKeys()) if (!keep.has(k)) await deleteFile(k);
  return state;
}

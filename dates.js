// Даты без часовых поясов: день — строка «ГГГГ-ММ-ДД», время — «ЧЧ:ММ», момент — «ГГГГ-ММ-ДДTЧЧ:ММ».
// Счёт дней идёт через Date.UTC только как календарная арифметика: в UTC и обратно ничего не переводим,
// поэтому 30.12 + 4 дня — всегда 03.01, в любом поясе и при переходе на летнее время.

export const MAX_DATE = '9999-12-31'; // как date.max в Python: «без даты» при сортировке

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function iso(y, m, d) {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Проверить строку «ГГГГ-ММ-ДД» (как date.fromisoformat). Возвращает её же или бросает ошибку. */
export function parseISO(s) {
  const m = ISO.exec(String(s ?? ''));
  if (!m) throw new Error(`Неверная дата: «${s}»`);
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1 || t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) {
    throw new Error(`Неверная дата: «${s}»`);
  }
  return iso(y, mo, d);
}

export function isISO(s) {
  try { parseISO(s); return true; } catch { return false; }
}

/** «08:00», «08:00:00» → «08:00» (как time.fromisoformat + %H:%M). */
export function parseTime(s) {
  const m = TIME.exec(String(s ?? ''));
  if (!m || +m[1] > 23 || +m[2] > 59 || (m[3] && +m[3] > 59)) throw new Error(`Неверное время: «${s}»`);
  return `${m[1]}:${m[2]}`;
}

function parts(s) {
  const m = ISO.exec(s);
  if (!m) throw new Error(`Неверная дата: «${s}»`);
  return [+m[1], +m[2], +m[3]];
}

function days(s) {
  const [y, m, d] = parts(s);
  return Date.UTC(y, m - 1, d) / 86400000;
}

function fromDays(n) {
  const t = new Date(n * 86400000);
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export const year = (s) => parts(s)[0];
export const month = (s) => parts(s)[1];
export const day = (s) => parts(s)[2];

export function addDays(s, n) {
  return fromDays(days(s) + n);
}

/** a − b в днях (как (a - b).days). */
export function diffDays(a, b) {
  return days(a) - days(b);
}

/** День недели как date.weekday(): понедельник — 0, воскресенье — 6. */
export function weekday(s) {
  return (new Date(days(s) * 86400000).getUTCDay() + 6) % 7;
}

/** Сегодня по часам телефона (местная дата, не UTC). */
export function todayLocal(now = new Date()) {
  return iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** «03.01» или «03.01.2027» (как rules.fmt). */
export function fmt(s, withYear = false) {
  const [y, m, d] = parts(s);
  return withYear ? `${pad(d)}.${pad(m)}.${y}` : `${pad(d)}.${pad(m)}`;
}

export const maxDate = (a, b) => (a >= b ? a : b);
export const minDate = (a, b) => (a <= b ? a : b);

// ---------- момент «ГГГГ-ММ-ДДTЧЧ:ММ» (местное «плавающее» время) ----------

export const combine = (d, t) => `${d}T${parseTime(t)}`;

export function addMinutes(dt, minutes) {
  const [d, t] = dt.split('T');
  const [h, mi] = t.split(':').map(Number);
  let total = h * 60 + mi + minutes;
  const shift = Math.floor(total / 1440);
  total -= shift * 1440;
  return `${addDays(d, shift)}T${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export const dtDate = (dt) => dt.split('T')[0];
export const dtTime = (dt) => dt.split('T')[1];

// Таблетки: график приёма по группам (утро, день, ближе к вечеру, вечер, на ночь), остатки, запас, отметки «выпил».
// Приём (слот) делится на подгруппы: «до еды» (время слота − food_min) и «основная» (время слота:
// во время / после еды / неважно + наружное). Отметка «выпил» — на подгруппу: ключ «ГГГГ-ММ-ДД|слот|часть».
// Лекарства без приёмов (slots: []) — «по мере надобности»: без напоминаний и остатков.
// Здесь нет браузера; состояние меняют только takeSlot / untakeSlot.
import { addDays, addMinutes, combine, diffDays, dtDate, dtTime, maxDate } from './dates.js';
import { plural } from './texts.js';

export const SLOTS = ['morning', 'day', 'afternoon', 'evening', 'night'];
export const PARTS = ['before', 'main'];
export const SLOT_NAMES = { morning: 'Утро', day: 'День', afternoon: 'Ближе к вечеру', evening: 'Вечер', night: 'На ночь' };
export const DEFAULT_SLOTS = { morning: '08:00', day: '14:00', afternoon: '17:00', evening: '20:00', night: '22:30' };
export const FOODS = { before: 'До еды', with: 'Во время еды', after: 'После еды', any: 'Не важно' };
export const ROUTES = { inside: 'Внутрь', outside: 'Наружно' };
export const BEFORE_MIN = 30; // «до еды» без числа — за 30 минут
export const NOW_WINDOW_MIN = 180; // неотмеченный приём остаётся «сейчас» 3 часа
export const ICS_DAYS = 90; // напоминания в Календарь — не дальше 3 месяцев

// Формы единиц: [1, 2–4, 5+, «по 1 …»]. Незнакомая единица (например «на очаги») не склоняется.
export const UNITS = {
  таблетка: ['таблетка', 'таблетки', 'таблеток', 'таблетке'],
  капсула: ['капсула', 'капсулы', 'капсул', 'капсуле'],
  саше: ['саше', 'саше', 'саше', 'саше'],
  пакетик: ['пакетик', 'пакетика', 'пакетиков', 'пакетику'],
  мл: ['мл', 'мл', 'мл', 'мл'],
  капля: ['капля', 'капли', 'капель', 'капле'],
  доза: ['доза', 'дозы', 'доз', 'дозе'],
};

// ---------- тексты ----------

const r2 = (x) => Math.round(x * 100) / 100;
export const fmtQty = (x) => String(r2(x)).replace('.', ',');
const forms = (unit) => (Object.hasOwn(UNITS, unit) ? UNITS[unit] : [unit, unit, unit, unit]);

/** «3 таблетки», «1 капсула», «0,5 таблетки», «5 мл». */
export function qty(n, unit) {
  const v = r2(n);
  const f = forms(unit);
  return `${fmtQty(v)} ${Number.isInteger(v) ? plural(v, f[0], f[1], f[2]) : f[1]}`;
}

/** «по 1 таблетке», «по 2 таблетки», «по 0,5 таблетки». */
export function qtyEach(n, unit) {
  const v = r2(n);
  const f = forms(unit);
  const w = !Number.isInteger(v) ? f[1] : v % 10 === 1 && v % 100 !== 11 ? f[3] : plural(v, f[0], f[1], f[2]);
  return `по ${fmtQty(v)} ${w}`;
}

export const daysWord = (n) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
export const intakesWord = (n) => `${n} ${plural(n, 'приём', 'приёма', 'приёмов')}`;
export const timesWord = (n) => `${n} ${plural(n, 'раз', 'раза', 'раз')} в день`;
export const leftWord = (n) => plural(n, 'остался', 'осталось', 'осталось');

/** Доза одной строкой: «1 таблетка» или текст без числа («нанести на очаги»). */
export const doseText = (m) => (m.dose_qty === null || m.dose_qty === undefined ? m.dose_unit : qty(m.dose_qty, m.dose_unit));

export const isOutside = (m) => m.route === 'outside';
export const isScheduled = (m) => m.slots.length > 0;
const isBefore = (m) => !isOutside(m) && m.food === 'before';
const counted = (m) => !isOutside(m) && m.dose_qty !== null && m.dose_qty !== undefined; // входит в «3 таблетки»
export const beforeMin = (m) => (m.food_min === null || m.food_min === undefined ? BEFORE_MIN : m.food_min);
export const partOf = (m) => (isBefore(m) ? 'before' : 'main');

/** «за 30 мин до еды», «во время еды», «после еды»; для «неважно» и наружного — пусто. */
export function foodText(m) {
  if (isOutside(m)) return '';
  if (m.food === 'before') return beforeMin(m) ? `за ${beforeMin(m)} мин до еды` : 'до еды';
  if (m.food === 'with') return 'во время еды';
  if (m.food === 'after') return m.food_min ? `через ${m.food_min} мин после еды` : 'после еды';
  return '';
}

/** Сколько всего штук в группе: «3 таблетки», «2 таблетки и 1 капсула». Наружное не считаем. */
export function totalText(meds) {
  const by = new Map();
  for (const m of meds.filter(counted)) by.set(m.dose_unit, (by.get(m.dose_unit) || 0) + m.dose_qty);
  const parts = [...by].map(([u, n]) => qty(n, u));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} и ${parts.at(-1)}` : parts[0] || '';
}

/** «3 таблетки», «2 таблетки + наружно», «наружно», иначе — названия. */
export function partSummary(meds) {
  const total = totalText(meds);
  const out = meds.some(isOutside);
  if (total) return out ? `${total} + наружно` : total;
  if (out && meds.every(isOutside)) return 'наружно';
  return meds.map((m) => m.name).join(', ');
}

/** Подпись подгруппы: «за 30 мин до еды», «после еды», «наружно». */
export function partCaption(p) {
  if (p.part === 'before') return p.min ? `за ${p.min} мин до еды` : 'до еды';
  const inside = p.meds.filter((m) => !isOutside(m));
  if (!inside.length) return 'наружно';
  const foods = [...new Set(inside.map(foodText).filter(Boolean))];
  return foods.length === 1 ? foods[0] : 'приём';
}

// ---------- кто и когда пьёт ----------

const FOOD_ORDER = { before: 0, with: 1, any: 2, after: 3 };

export const slotTime = (state, s) => (state.med_slots && state.med_slots[s]) || DEFAULT_SLOTS[s];

/** Приёмы по времени (при странных настройках — всё равно по часам). */
export function orderedSlots(state) {
  return SLOTS.map((s, i) => [s, slotTime(state, s), i])
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[2] - b[2])).map(([s, t]) => [s, t]);
}

/** Конец лекарства: у связанного с курсом — всегда дата курса. */
export function medEnd(state, m) {
  if (m.course_id !== null && m.course_id !== undefined) {
    const c = state.courses.find((x) => x.id === m.course_id);
    if (c) return c.end_date || null;
  }
  return m.end_date || null;
}

export function isActive(state, m, d) {
  const end = medEnd(state, m);
  return (!m.start_date || m.start_date <= d) && (end === null || d <= end);
}

/** Кто пьёт в этот приём этого дня: до еды → во время → неважно → после, наружное в конце. */
export function groupMeds(state, d, slot) {
  const key = (m) => (isOutside(m) ? 9 : FOOD_ORDER[m.food] ?? 2);
  return state.meds.filter((m) => m.slots.includes(slot) && isActive(state, m, d))
    .sort((a, b) => key(a) - key(b) || a.id - b.id);
}

/** Подгруппы дня по времени: [{date, slot, part, time, slotTime, min, meds}]. */
export function dayParts(state, d) {
  const out = [];
  for (const [slot, time] of orderedSlots(state)) {
    const meds = groupMeds(state, d, slot);
    const before = meds.filter(isBefore);
    const main = meds.filter((m) => !isBefore(m));
    if (before.length) {
      const min = Math.max(...before.map(beforeMin));
      out.push({ date: d, slot, part: 'before', slotTime: time, time: dtTime(addMinutes(combine(d, time), -min)), min, meds: before });
    }
    if (main.length) out.push({ date: d, slot, part: 'main', slotTime: time, time, min: 0, meds: main });
  }
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

export const logKey = (d, slot, part) => `${d}|${slot}|${part}`;
const logOf = (state, p) => (state.med_log || {})[logKey(p.date, p.slot, p.part)] || null;

/** Подгруппы дня со статусом: taken / now / ahead / missed. now — «ГГГГ-ММ-ДДTЧЧ:ММ». */
export function dayPlan(state, now, d = dtDate(now)) {
  return dayParts(state, d).map((p) => {
    const log = logOf(state, p);
    const at = combine(d, p.time);
    const status = log ? 'taken' : at > now ? 'ahead' : addMinutes(at, NOW_WINDOW_MIN) >= now ? 'now' : 'missed';
    return { ...p, at, status, taken_at: log ? log.taken_at : null };
  });
}

/** Ближайшая неотмеченная подгруппа: прошло не больше 3 ч — «сейчас», иначе следующая.
 *  Вчерашний поздний приём (на ночь) тоже ловим, если 3 часа ещё не прошли. */
export function nextIntake(state, now) {
  const today = dtDate(now);
  const from = addMinutes(now, -NOW_WINDOW_MIN);
  for (const d of [addDays(today, -1), today]) {
    for (const p of dayParts(state, d)) {
      const at = combine(d, p.time);
      if (at < from || logOf(state, p)) continue;
      return { ...p, at, kind: at <= now ? 'now' : 'next' };
    }
  }
  const ahead = state.meds.some((m) => {
    const end = medEnd(state, m);
    return isScheduled(m) && (end === null || end > today);
  });
  if (!ahead) return null;
  for (let i = 1; i <= 366; i++) {
    const d = addDays(today, i);
    const ps = dayParts(state, d);
    if (ps.length) return { ...ps[0], at: combine(d, ps[0].time), kind: 'next' };
  }
  return null;
}

// ---------- сколько осталось ----------

/** Остаток по лекарству на сегодня. state: active / future / done / asneeded.
 *  days — с сегодняшним; intakes — приёмы без уже отмеченных сегодня; pieces — штуки;
 *  stock — {left: на сколько приёмов хватит, until: последний день с запасом, short: сколько докупить}. */
export function medStatus(state, m, today) {
  const end = medEnd(state, m);
  if (!isScheduled(m)) return { state: 'asneeded', end };
  const from = m.start_date ? maxDate(m.start_date, today) : today;
  if (end && end < from) return { state: 'done', end };
  const n = m.slots.length;
  const takenToday = from === today
    ? m.slots.filter((s) => ((state.med_log || {})[logKey(today, s, partOf(m))]?.ids || []).includes(m.id)).length : 0;
  const days = end ? diffDays(end, from) + 1 : null;
  const outside = isOutside(m);
  const intakes = end && !outside ? days * n - takenToday : null;
  const pieces = intakes !== null && counted(m) ? r2(intakes * m.dose_qty) : null;
  let stock = null;
  if (counted(m) && m.stock !== null && m.stock !== undefined) {
    const left = Math.floor(m.stock / m.dose_qty + 1e-9);
    const first = n - takenToday;
    const until = left <= 0 ? null : left <= first ? from : addDays(from, Math.ceil((left - first) / n));
    const short = pieces !== null && m.stock + 1e-9 < pieces ? r2(pieces - m.stock) : 0;
    stock = { left, until, short };
  }
  return { state: from > today ? 'future' : 'active', end, from, days, intakes, pieces, stock };
}

// ---------- отметки «выпил» ----------

/** Отметить подгруппу. Запас уменьшается на дозу каждого лекарства (не ниже нуля);
 *  сколько списали — в used, чтобы отмена вернула ровно столько же. */
export function takeSlot(state, d, slot, part, takenAt) {
  if (!SLOTS.includes(slot) || !PARTS.includes(part)) throw new Error('Неверный приём');
  const key = logKey(d, slot, part);
  if (!state.med_log) state.med_log = {};
  if (state.med_log[key]) return state.med_log[key];
  const p = dayParts(state, d).find((x) => x.slot === slot && x.part === part);
  if (!p) throw new Error('В этот приём пить нечего');
  const used = {};
  for (const m of p.meds) {
    if (counted(m) && m.stock !== null && m.stock !== undefined) {
      const u = r2(Math.min(m.stock, m.dose_qty));
      m.stock = r2(m.stock - u);
      used[m.id] = u;
    }
  }
  state.med_log[key] = { taken_at: takenAt, ids: p.meds.map((m) => m.id), used };
  return state.med_log[key];
}

export function untakeSlot(state, d, slot, part) {
  const key = logKey(d, slot, part);
  const e = (state.med_log || {})[key];
  if (!e) return;
  for (const [id, u] of Object.entries(e.used || {})) {
    const m = state.meds.find((x) => x.id === Number(id));
    if (m && m.stock !== null && m.stock !== undefined) m.stock = r2(m.stock + u);
  }
  delete state.med_log[key];
}

// ---------- отрезки для Календаря ----------

const sig = (m) => [m.id, m.name, m.route, m.dose_qty, m.dose_unit, m.food, m.food_min];

/** Отрезки с постоянным составом для каждой подгруппы: [{slot, part, time, start, until, meds, capped}].
 *  Сегодняшние подгруппы, чьё время прошло, не берём. capped — упёрлись в 90 дней, а курс идёт дальше. */
export function medSegments(state, now, days = ICS_DAYS) {
  const today = dtDate(now);
  const last = addDays(today, days - 1);
  const cur = new Map();
  const out = [];
  for (let d = today; d <= last; d = addDays(d, 1)) {
    const parts = new Map(dayParts(state, d).filter((p) => d !== today || combine(d, p.time) > now)
      .map((p) => [`${p.slot}|${p.part}`, p]));
    for (const slot of SLOTS) {
      for (const part of PARTS) {
        const k = `${slot}|${part}`;
        const p = parts.get(k);
        const key = p ? JSON.stringify([p.time, p.meds.map(sig)]) : null;
        const c = cur.get(k);
        if (c && c.key === key) { c.until = d; continue; }
        if (c) out.push(c);
        cur.set(k, p ? { slot, part, time: p.time, min: p.min, start: d, until: d, key, meds: p.meds } : null);
      }
    }
  }
  for (const c of cur.values()) if (c) out.push(c);
  for (const s of out) {
    s.capped = s.until === last && s.meds.some((m) => { const e = medEnd(state, m); return e === null || e > last; });
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

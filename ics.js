// Напоминания без сервера: файл .ics для Календаря iPhone (RFC 5545).
// Календарь iOS показывает не больше 2 сигналов на событие, поэтому каждое напоминание —
// отдельное событие со своим сигналом. Время и тексты — из reminders.js (перенос labs/reminders.py).
// Время «плавающее» (без TZID и без Z): 12:00 — это 12:00 по часам телефона.
// Таблетки — повторяющиеся события (RRULE:FREQ=DAILY;UNTIL=…), отрезки с постоянным составом считает meds.js.
import { addDays, addMinutes, combine, dtDate } from './dates.js';
import {
  ICS_DAYS, SLOT_NAMES, doseText, foodText, isOutside, medSegments, partSummary, totalText,
} from './meds.js';
import {
  D3_AT, EVE_AT, MORNING_BEFORE_MIN, RESULT_AT, TITLES,
  resultDate, textAfter, textD3, textEve, textMorning,
} from './reminders.js';
import { testsPhrase } from './texts.js';

const REMINDER_MIN = 15; // длительность события-напоминания
const VISIT_MIN = 60; // длительность самого визита

/** Экранирование TEXT: обратная косая, «;», «,», перевод строки. */
export function escapeText(s) {
  return String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

const enc = new TextEncoder();

/** Складывание длинных строк: не больше 75 байт в строке, продолжение начинается с пробела.
 *  Многобайтные буквы (кириллица, эмодзи) и пары вида «\,» не разрезаются. */
export function foldLine(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line.match(/\\[\s\S]|[\s\S]/gu) || []) {
    const b = enc.encode(ch).length;
    if (bytes + b > 75) {
      out.push(cur);
      cur = ' ' + ch;
      bytes = 1 + b;
    } else {
      cur += ch;
      bytes += b;
    }
  }
  out.push(cur);
  return out.join('\r\n');
}

/** «2027-01-01T12:00» → «20270101T120000» (плавающее местное время). */
export const icsLocal = (dt) => dt.replace(/-/g, '').replace(':', '') + '00';

/** DTSTAMP — всегда UTC: «20261216T101500Z». */
export const icsStamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** −90 мин → «-PT1H30M», 0 → «PT0M». */
export function icsTrigger(minutesBefore) {
  if (!minutesBefore) return 'PT0M';
  const h = Math.floor(minutesBefore / 60);
  const m = minutesBefore % 60;
  return `-PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}`;
}

/** События визита. now — «ГГГГ-ММ-ДДTЧЧ:ММ»: события, чей сигнал уже прошёл, не добавляем
 *  (кроме самого визита). Для запланированного визита срок результатов считаем от дня визита. */
export function visitEvents(v, tests, now = null) {
  const where = [v.lab_name, v.branch].filter(Boolean).join(' — ');
  const events = [];
  if (v.status === 'planned') {
    const d = v.planned_date;
    events.push({ kind: 'd3', start: combine(addDays(d, -3), D3_AT), minutes: REMINDER_MIN, alarm: 0,
      summary: TITLES.d3, description: textD3(v, tests) });
    events.push({ kind: 'eve', start: combine(addDays(d, -1), EVE_AT), minutes: REMINDER_MIN, alarm: 0,
      summary: TITLES.eve, description: textEve(v, tests) });
    events.push({ kind: 'visit', start: combine(d, v.planned_time), minutes: VISIT_MIN, alarm: MORNING_BEFORE_MIN,
      summary: `Анализы — ${testsPhrase(tests)}`, description: textMorning(v, tests), location: where, busy: true });
  }
  const done = v.done_date ? v : { ...v, done_date: v.planned_date };
  const rd = resultDate(done, tests);
  if (rd) {
    events.push({ kind: 'result', start: combine(rd, RESULT_AT), minutes: REMINDER_MIN, alarm: 0,
      summary: TITLES.result, description: textAfter(done, tests) });
  }
  if (!now) return events;
  return events.filter((e) => e.kind === 'visit' || addMinutes(e.start, -e.alarm) > now);
}

/** Текст .ics: строки через CRLF, длинные строки сложены, текст экранирован. */
export function buildIcs(events, { uid = 'visit', stamp = new Date() } = {}) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Zdorovie PWA//Analizy//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  const ds = icsStamp(stamp);
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid || `${e.kind}-${uid}`}@zdorovie.pwa`,
      `DTSTAMP:${ds}`,
      `DTSTART:${icsLocal(e.start)}`,
      `DTEND:${icsLocal(addMinutes(e.start, e.minutes))}`,
    );
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    lines.push(
      `SUMMARY:${escapeText(e.summary)}`,
      `DESCRIPTION:${escapeText(e.description)}`,
    );
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    lines.push(
      `TRANSP:${e.busy ? 'OPAQUE' : 'TRANSPARENT'}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(e.summary)}`,
      `TRIGGER:${icsTrigger(e.alarm)}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** Готовый файл визита. salt — метка установки, чтобы UID не совпадали между телефонами. */
export function visitIcs(v, tests, { now = null, stamp = new Date(), salt = '' } = {}) {
  const events = visitEvents(v, tests, now);
  return { events, text: buildIcs(events, { uid: `v${v.id}${salt ? `-${salt}` : ''}`, stamp }) };
}

// ---------- таблетки: повторяющиеся события ----------

const PILL_MIN = 15;

/** Короткая устойчивая метка (FNV-1a): одинаковый состав → одинаковый UID при повторном добавлении. */
export function shortHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function pillLine(m) {
  if (isOutside(m)) return `Наружно: ${m.name} — ${doseText(m)}`;
  const food = foodText(m);
  return `• ${m.name} — ${doseText(m)}${food ? `, ${food}` : ''}`;
}

/** Одно событие на отрезок с постоянным составом: каждый день в это время, сигнал в момент приёма. */
export function medsEvents(state, now, salt = '') {
  return medSegments(state, now).map((s) => {
    const slot = SLOT_NAMES[s.slot].toLowerCase();
    const total = totalText(s.meds);
    const outside = s.meds.some(isOutside);
    let summary;
    if (s.part === 'before') summary = `Таблетки: ${slot}, до еды — ${total || s.meds.map((m) => m.name).join(', ')}`;
    else if (total) summary = `Таблетки: ${slot} — ${total}${outside ? ' + наружно' : ''}`;
    else summary = `${SLOT_NAMES[s.slot]}: ${partSummary(s.meds)} — ${s.meds.map((m) => m.name).join(', ')}`;
    const head = s.part === 'before' ? `За ${s.min} мин до еды:` : '';
    const description = [head, ...s.meds.map(pillLine), 'Выпили — отметьте в приложении «Здоровье».']
      .filter(Boolean).join('\n');
    const tag = shortHash(`${s.key}|${s.capped ? 'open' : s.until}`);
    return {
      kind: 'pill',
      uid: `pill-${s.slot}-${s.part}-${tag}${salt ? `-${salt}` : ''}`,
      start: combine(s.start, s.time),
      minutes: PILL_MIN,
      alarm: 0,
      rrule: s.until > s.start ? `FREQ=DAILY;UNTIL=${icsLocal(combine(s.until, s.time))}` : '',
      summary,
      description,
      capped: s.capped,
    };
  });
}

/** Файл .ics со всеми приёмами на 90 дней. capped — есть бессрочные или длинные курсы: добавить снова через 3 месяца. */
export function medsIcs(state, { now, stamp = new Date(), salt = '' } = {}) {
  const events = medsEvents(state, now, salt);
  return {
    events,
    text: buildIcs(events, { uid: 'meds', stamp }),
    capped: events.some((e) => e.capped),
    last: addDays(dtDate(now), ICS_DAYS - 1),
  };
}

export const icsDataUrl = (text) => 'data:text/calendar;charset=utf-8,' + encodeURIComponent(text);

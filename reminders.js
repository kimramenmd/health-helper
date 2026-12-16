// Напоминания по визиту (ТЗ, п.26): за 3 дня, накануне вечером, утром за 1,5 часа, после сдачи.
// Перенос labs/reminders.py. Моменты — строки «ГГГГ-ММ-ДДTЧЧ:ММ» в местном времени.
import { addDays, addMinutes, combine, weekday } from './dates.js';
import { WEEKDAYS } from './grouping.js';
import { getPrep } from './prep.js';
import { fmt } from './rules.js';

export const D3_AT = '12:00'; // днём
export const EVE_AT = '20:00'; // накануне вечером
export const MORNING_BEFORE_MIN = 90; // за 1 ч 30 мин
export const RESULT_AT = '10:00';

// Филиалы лаборатории: адрес и часы. Заполнить, когда владелец скажет лабораторию.
export const BRANCHES = new Map();

// Заголовки, как в labs/queue.py (TITLES).
export const TITLES = {
  d3: 'Через 3 дня сдаём анализы',
  eve: 'Завтра анализы',
  morning: 'Сегодня анализы',
  result: 'Пора проверить результаты',
};

function preps(tests) {
  const out = [];
  for (const t of tests) {
    const p = getPrep(t.prep_id);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

const when = (v) => `${WEEKDAYS[weekday(v.planned_date)]}, ${fmt(v.planned_date)}, к ${v.planned_time}`;

function place(v) {
  const info = BRANCHES.get(v.branch) || {};
  const name = [v.lab_name, v.branch].filter(Boolean).join(' — ') || 'лаборатория не выбрана';
  return [`📍 ${name}`, `Адрес: ${info.address || 'уточнить'}`, `Часы работы: ${info.hours || 'уточнить'}`];
}

const noPrice = (t) => t.price === null || t.price === undefined;

function total(tests) {
  const sum = tests.reduce((s, t) => s + (t.price || 0), 0);
  const unknown = tests.filter(noPrice).map((t) => t.name);
  let s = `💰 Сумма: ${sum} лей`;
  if (unknown.length) s += ` + ${unknown.join(', ')} (цену уточнить)`;
  return s;
}

function bringList(ps) {
  const bring = [];
  for (const p of ps) for (const b of p.bring) if (!bring.includes(b)) bring.push(b);
  return bring;
}

export function textD3(v, tests) {
  const ps = preps(tests);
  const lines = [`Через 3 дня сдаём анализы — ${when(v)}.`];
  const buy = ps.flatMap((p) => p.buy_ahead);
  if (buy.length) lines.push('Купите заранее: ' + buy.join('; ') + '.');
  const startNow = ps.flatMap((p) => p.avoid_before.filter((a) => a.days >= 3).map((a) => a.text));
  if (startNow.length) {
    lines.push('С сегодняшнего дня не принимать:', ...startNow.map((a) => `• ${a}`));
  }
  return lines.join('\n');
}

/** Полная инструкция — целиком в сообщении (критерий 20). */
export function textEve(v, tests) {
  const lines = [`Завтра анализы — ${when(v)}.`, '', ...place(v), ''];
  lines.push(`Сдаём (${tests.length}):`);
  lines.push(...tests.map((t) => `• ${t.name}` + (t.price ? ` — ${t.price} лей` : '')));
  lines.push(total(tests));
  for (const t of tests) if (t.lab_constraint) lines.push(`⚠️ ${t.name}: ${t.lab_constraint}`);
  for (const p of preps(tests)) {
    lines.push('', `🧾 Подготовка: ${p.title}`, ...p.steps.map((s) => `• ${s}`));
    if (p.avoid_before.length) {
      lines.push('Не принимать / избегать:', ...p.avoid_before.map((a) => `• ${a.text}`));
    }
  }
  const bring = bringList(preps(tests));
  if (bring.length) lines.push('', '🎒 Взять с собой:', ...bring.map((b) => `• ${b}`));
  return lines.join('\n');
}

export function textMorning(v, tests) {
  const ps = preps(tests);
  const lines = [`Сегодня анализы, прийти к ${v.planned_time}` + (v.branch ? `, ${v.branch}` : '') + '.'];
  if (ps.some((p) => p.fasting)) lines.push('🚫 Не есть. Чай, кофе, сок, жвачку — нельзя. Воду можно.');
  for (const p of ps) {
    lines.push(...p.morning.filter((m) => !(p.fasting && (m.startsWith('Не есть') || m.startsWith('Воду'))))
      .map((m) => `• ${m}`));
  }
  const bring = bringList(ps);
  if (bring.length) lines.push('🎒 Взять: ' + bring.map((b, i) => (i ? b.toLowerCase() : b)).join(', ') + '.');
  return lines.join('\n');
}

export function resultDate(v, tests) {
  if (!v.done_date) return null;
  const days = tests.map((t) => t.turnaround_days).filter((d) => d !== null && d !== undefined);
  return addDays(v.done_date, days.length ? Math.max(...days) : 1);
}

export function textAfter(v, tests) {
  const d = resultDate(v, tests);
  const lines = [`Сдали ✅ Результаты ожидаются ${fmt(d)}. В этот день напомню проверить.`];
  for (const t of tests) {
    if (t.turnaround_days !== null && t.turnaround_days !== undefined) {
      lines.push(`• ${t.name} — ${fmt(addDays(v.done_date, t.turnaround_days))}`);
    } else {
      lines.push(`• ${t.name} — срок уточнить`);
    }
  }
  return lines.join('\n');
}

export function textResult(v) {
  return `Сегодня должны быть готовы результаты анализов от ${fmt(v.done_date)}. Проверьте в лаборатории.`;
}

/** Все напоминания визита с моментом срабатывания. */
export function schedule(v, tests) {
  const d = v.planned_date;
  const out = [
    { kind: 'd3', at: combine(addDays(d, -3), D3_AT), text: textD3(v, tests) },
    { kind: 'eve', at: combine(addDays(d, -1), EVE_AT), text: textEve(v, tests) },
    { kind: 'morning', at: addMinutes(combine(d, v.planned_time), -MORNING_BEFORE_MIN), text: textMorning(v, tests) },
  ];
  if (v.status === 'done' && v.done_date) {
    out.push({ kind: 'result', at: combine(resultDate(v, tests), RESULT_AT), text: textResult(v) });
  }
  return out;
}

/** Что напомнить сейчас: наступившие и ещё не отправленные.
 *  Устаревшее не шлём: если уже пора следующего напоминания, предыдущее пропускаем. */
export function due(v, tests, now) {
  let items = schedule(v, tests).filter((r) => r.at <= now);
  if (v.status === 'done') items = items.filter((r) => r.kind === 'result');
  if (!items.length) return [];
  const latest = items.reduce((a, b) => (b.at > a.at ? b : a));
  return (v.reminder_sent || {})[latest.kind] ? [] : [latest];
}

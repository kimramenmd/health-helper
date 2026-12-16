// Группировка анализов в один поход (ТЗ, п.25). Перенос labs/grouping.py.
import { addDays, diffDays, maxDate, minDate, month, day, weekday } from './dates.js';
import { getPrep, prepsCompatible } from './prep.js';
import { evaluate } from './rules.js';

export const WINDOW_DAYS = 7; // earliest_date всех анализов похода — в пределах 7 дней

// Выходные Молдовы с постоянной датой (Пасха и Радоница меняются — добавлять по году).
export const HOLIDAYS = new Set(['1-1', '1-7', '1-8', '3-8', '5-1', '5-9', '6-1', '8-27', '8-31', '12-25']);

export const WEEKDAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
export const WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function isWorkday(d) {
  return weekday(d) < 5 && !HOLIDAYS.has(`${month(d)}-${day(d)}`);
}

export function nextWorkday(d) {
  while (!isWorkday(d)) d = addDays(d, 1);
  return d;
}

/** Поход: анализы, самая ранняя общая дата, предложенный день, окно и предупреждения. */
export class Proposal {
  constructor({ tests, earliest, proposed, latest = null }) {
    this.tests = tests;
    this.earliest = earliest; // самая ранняя дата, когда можно сдать ВСЕ анализы похода
    this.proposed = proposed; // предлагаемый день: первый рабочий не раньше earliest и сегодня
    this.latest = latest; // не позже (если у кого-то окно)
    this.constraint_lines = [];
    this.conflict_lines = [];
  }

  get total() {
    return this.tests.reduce((s, t) => s + (t.price || 0), 0);
  }

  get unknown_price() {
    return this.tests.filter((t) => t.price === null || t.price === undefined);
  }

  get materials() {
    const out = [];
    for (const t of this.tests) if (!out.includes(t.material)) out.push(t.material);
    return out;
  }
}

function fits(group, t) {
  for (const g of group) {
    if (t.material === 'инструментальное' || g.material === 'инструментальное') {
      if (t.material !== g.material) return false;
    }
    if (t.material !== g.material && !prepsCompatible(g.prep_id, t.prep_id)) return false;
    if (g.lab_constraint && t.lab_constraint && g.lab_constraint !== t.lab_constraint) return false;
  }
  return true;
}

/** Предложения походов из анализов со статусом planned, у которых есть дата. */
export function groupTests(tests, courses, results, today) {
  const cands = [];
  for (const t of tests) {
    if (t.status !== 'planned' || t.linked_visit_id) continue;
    const r = evaluate(t.timing_rule, courses, results);
    if (!r.active || r.earliest === null) continue;
    cands.push([r.earliest, r.latest, t]);
  }
  cands.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2].id - b[2].id));

  const groups = []; // [start, latest, [tests], [earliests]]
  for (const [earliest, latest, t] of cands) {
    let placed = false;
    for (const g of groups) {
      const [start, gLatest, members] = g;
      if (diffDays(earliest, start) >= WINDOW_DAYS) continue;
      if (gLatest && earliest > gLatest) continue;
      if (latest && start > latest) continue;
      if (!fits(members, t)) continue;
      members.push(t);
      g[3].push(earliest);
      if (latest) g[1] = gLatest ? minDate(gLatest, latest) : latest;
      placed = true;
      break;
    }
    if (!placed) groups.push([earliest, latest, [t], [earliest]]);
  }

  const proposals = [];
  for (const [, latest, members, earliests] of groups) {
    const earliest = earliests.reduce(maxDate);
    const p = new Proposal({ tests: members, earliest, proposed: nextWorkday(maxDate(earliest, today)), latest });
    p.constraint_lines = constraintLines(members);
    proposals.push(p);
  }
  markConflicts(proposals);
  return proposals;
}

function constraintLines(members) {
  const lines = [];
  const constrained = members.filter((t) => t.lab_constraint);
  const free = members.filter((t) => !t.lab_constraint);
  for (const t of constrained) {
    const tail = free.length ? ', остальные — в любом филиале' : '';
    lines.push(`⚠️ ${t.name}: ${t.lab_constraint}${tail}`);
  }
  for (const t of members) {
    const p = getPrep(t.prep_id);
    if (p && p.before_time) lines.push(`⚠️ ${t.name}: забор строго до ${p.before_time}`);
  }
  return lines;
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/** Анализы, которые по сроку могли бы идти вместе, но разведены из-за разных филиалов. */
function markConflicts(proposals) {
  for (const a of proposals) {
    for (const b of proposals) {
      if (a === b || Math.abs(diffDays(a.earliest, b.earliest)) >= WINDOW_DAYS) continue;
      const ca = new Set(a.tests.filter((t) => t.lab_constraint).map((t) => t.lab_constraint));
      const cb = new Set(b.tests.filter((t) => t.lab_constraint).map((t) => t.lab_constraint));
      if (ca.size && cb.size && !sameSet(ca, cb)) {
        const names = b.tests.map((t) => t.name).join(', ');
        a.conflict_lines.push(`⚠️ Отдельным походом: ${names} — другой филиал (${[...cb].join(', ')})`);
      }
    }
  }
}

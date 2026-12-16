// Правила сроков (ТЗ, п.24): движок вычисляет earliest_date по timing_rule. Перенос labs/rules.py.
// courses — Map(id → курс), results — Map(code → последний результат).
import { addDays, day, fmt, iso, month, parseISO, year } from './dates.js';

export { fmt };

const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function addMonths(d, months) {
  const m0 = month(d) - 1 + months;
  const y = year(d) + Math.floor(m0 / 12);
  const m = ((m0 % 12) + 12) % 12 + 1;
  return iso(y, m, Math.min(day(d), daysInMonth(y, m)));
}

/** int(x) из Python: целое число или строка с целым, иначе ошибка. */
export function toInt(x) {
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) throw new Error(`не число: «${x}»`);
    return Math.trunc(x);
  }
  if (typeof x === 'boolean') return x ? 1 : 0;
  const s = String(x ?? '').trim();
  if (!/^[+-]?\d+$/.test(s)) throw new Error(`не число: «${x}»`);
  return parseInt(s, 10);
}

/** f"{x:g}" из Python: 6.1 → «6.1», 80.0 → «80», 1e-05 → «1e-05». */
export function fmtG(x) {
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  if (!Number.isFinite(x)) return Number.isNaN(x) ? 'nan' : (x > 0 ? 'inf' : '-inf');
  const [mant, expStr] = x.toExponential(5).split('e');
  const e = parseInt(expStr, 10);
  const strip = (s) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);
  if (e < -4 || e >= 6) {
    const sign = e < 0 ? '-' : '+';
    return `${strip(mant)}e${sign}${String(Math.abs(e)).padStart(2, '0')}`;
  }
  return strip(x.toFixed(Math.max(0, 5 - e)));
}

export function ruleResult(o = {}) {
  return {
    earliest: null, // самая ранняя дата; null — даты нет
    latest: null, // конец окна (interval_from с months_max)
    active: true, // false — анализ пока не нужен (after_result не сработал)
    waiting_for: '', // чего ждём, словами
    on_demand: false,
    not_needed: false, // after_result: результат пришёл, порог не превышен
    ...o,
  };
}

const COND = /^\s*value\s*(>=|<=|>|<|==|!=)\s*(-?\d+(?:[.,]\d+)?)\s*$/;
const TEXT = /^\s*(flag|text)\s*(==|!=)\s*([\p{L}\p{N}_-]+)\s*$/u;
const OPS = {
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};
export const POSITIVE = new Set(['positive', 'обнаружено', 'положительно', 'pozitiv', 'detectat']);

const isResult = (v) => v !== null && typeof v === 'object';

/** Условия без eval: «value >= 5.7», «flag == high», «text == positive».
 *  value — число или результат анализа (для flag/text нужен результат). */
export function checkCondition(condition, value) {
  const cond = condition || '';
  let m = COND.exec(cond);
  if (m) {
    const num = isResult(value) ? value.value : value;
    if (num === null || num === undefined) return false;
    return OPS[m[1]](num, parseFloat(m[2].replace(',', '.')));
  }
  m = TEXT.exec(cond);
  if (m && isResult(value)) {
    const [, field, op, want] = m;
    let have;
    if (field === 'flag') {
      have = value.flag || '';
    } else {
      const t = (value.value_text || '').trim().toLowerCase();
      have = POSITIVE.has(t) ? 'positive' : (t ? 'negative' : '');
    }
    return op === '==' ? have === want : have !== want;
  }
  throw new Error(`Непонятное условие: «${condition}» (нужно вида «value >= 5.7» или «flag == high»)`);
}

function need(rule, key) {
  if (!Object.hasOwn(rule, key)) throw new Error(`в правиле нет поля ${key}`);
  return rule[key];
}

export function evaluate(rule, courses, results) {
  rule = rule || {};
  const kind = Object.hasOwn(rule, 'type') ? rule.type : 'on_demand';

  if (kind === 'on_demand') {
    return ruleResult({ on_demand: true, waiting_for: 'по решению врача' });
  }

  if (kind === 'fixed_date') {
    return ruleResult({ earliest: parseISO(need(rule, 'date')) });
  }

  if (kind === 'after_course_end') {
    const course = courses.get(need(rule, 'course_id'));
    if (!course) return ruleResult({ active: false, waiting_for: 'курс лечения не найден' });
    if (!course.end_date) {
      return ruleResult({ waiting_for: `ждём окончания курса «${course.name}», дата не задана` });
    }
    // «Через N дней после окончания»: N полных дней без препарата.
    // Курс до 30.12, plus_days 3 → свободны 31.12, 01.01, 02.01 → сдавать с 03.01 (как в ТЗ, п.28).
    const plus = toInt(Object.hasOwn(rule, 'plus_days') ? rule.plus_days : 0);
    return ruleResult({ earliest: addDays(course.end_date, plus + 1), waiting_for: 'ждём окончания курса лечения' });
  }

  if (kind === 'interval_from') {
    const anchor = parseISO(need(rule, 'anchor_date'));
    const monthsMin = Object.hasOwn(rule, 'months_min') ? rule.months_min : 0;
    const start = addMonths(anchor, toInt(monthsMin));
    const end = rule.months_max ? addMonths(anchor, toInt(rule.months_max)) : null;
    const text = end
      ? `контроль в окне ${fmt(start)}–${fmt(end, true)}`
      : `контроль не раньше чем через ${monthsMin} мес. после ${fmt(anchor)}`;
    return ruleResult({ earliest: start, latest: end, waiting_for: text });
  }

  if (kind === 'after_result') {
    const code = need(rule, 'depends_on_code');
    const res = results.get(code);
    if (!res) return ruleResult({ active: false, waiting_for: `ждём результата ${code}` });
    const shown = res.value !== null && res.value !== undefined ? fmtG(res.value) : (res.value_text || res.flag || '?');
    if (checkCondition(need(rule, 'condition'), res)) {
      return ruleResult({ earliest: res.date, waiting_for: `${code} = ${shown}, нужен повтор` });
    }
    return ruleResult({ active: false, not_needed: true, waiting_for: `не нужен: ${code} = ${shown}, порог не превышен` });
  }

  throw new Error(`Неизвестное правило срока: «${kind}»`);
}

/** Пересчитать earliest_date у всех анализов (критерий 17). Возвращает изменившиеся. */
export function recalc(tests, courses, results) {
  const changed = [];
  for (const t of tests) {
    const next = evaluate(t.timing_rule, courses, results).earliest;
    if (next !== t.earliest_date) {
      t.earliest_date = next;
      changed.push(t);
    }
  }
  return changed;
}

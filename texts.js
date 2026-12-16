// Тексты: экран «Что сдать» (п.29), /next, предложение визита (п.25). Перенос labs/texts.py.
import { MAX_DATE, weekday } from './dates.js';
import { Proposal, WEEKDAYS, groupTests } from './grouping.js';
import { evaluate, fmt } from './rules.js';

export const GENITIVE = { кровь: 'крови', кал: 'кала', моча: 'мочи', мазок: 'мазка' };
const genitive = (m) => (Object.hasOwn(GENITIVE, m) ? GENITIVE[m] : null);

export function plural(n, one, few, many) {
  if (n % 10 === 1 && n % 100 !== 11) return one;
  if (n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)) return few;
  return many;
}

/** «4 анализа кала», «3 анализа (кал, кровь)», «УЗИ …». */
export function testsPhrase(tests) {
  const n = tests.length;
  const word = `${n} ${plural(n, 'анализ', 'анализа', 'анализов')}`;
  const mats = [];
  for (const t of tests) if (!mats.includes(t.material)) mats.push(t.material);
  if (mats.length === 1) {
    if (genitive(mats[0])) return `${word} ${genitive(mats[0])}`;
    return n === 1 ? tests[0].name : word;
  }
  return `${word} (${mats.join(', ')})`;
}

export function money(p, approx = true) {
  if (!p.unknown_price.length) return `${p.total} лей`;
  const known = p.tests.filter((t) => t.price !== null && t.price !== undefined);
  if (!known.length) return 'цена не известна';
  return `${approx ? 'примерно ' : ''}${p.total} лей`;
}

export function unknownLine(p) {
  if (!p.unknown_price.length) return '';
  return `+ ${p.unknown_price.map((t) => t.name).join(', ')}: цену уточнить`;
}

export function dayName(d) {
  return `${fmt(d)}, ${WEEKDAYS[weekday(d)]}`;
}

// ---------- экран «Что сдать» ----------

const item = (test, line, when = MAX_DATE) => ({ test, line, when });

export function buildScreen(tests, courses, results, today) {
  const s = { ready: [], waiting: [], no_term: [], scheduled: [], not_needed: [] };
  for (const t of tests) {
    if (t.status === 'done' || t.status === 'cancelled') continue;
    const r = evaluate(t.timing_rule, courses, results);
    if (t.status === 'scheduled') {
      s.scheduled.push(item(t, t.name));
    } else if (r.on_demand) {
      s.no_term.push(item(t, `${t.name}: ${r.waiting_for}`));
    } else if (r.not_needed) {
      s.not_needed.push(item(t, `${t.name}: ${r.waiting_for}`));
    } else if (r.earliest !== null && r.earliest <= today) {
      if (r.latest && r.latest < today) {
        s.ready.push(item(t, `${t.name}: окно прошло ${fmt(r.latest, true)}, спросить врача`));
      } else {
        const until = r.latest ? `, до ${fmt(r.latest, true)}` : '';
        s.ready.push(item(t, `${t.name}: можно сдавать${until}`));
      }
    } else if (r.earliest !== null) {
      s.waiting.push(item(t, `${t.name}: не раньше ${fmt(r.earliest, true)}, ${r.waiting_for}`, r.earliest));
    } else {
      s.waiting.push(item(t, `${t.name}: ${r.waiting_for}`));
    }
  }
  s.waiting.sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : a.test.id - b.test.id));
  return s;
}

export function screenText(s) {
  const out = [];
  for (const [title, items] of [['✅ ГОТОВО К СДАЧЕ', s.ready], ['⏳ ЖДЁМ СРОКА', s.waiting],
    ['📝 БЕЗ СРОКА', s.no_term], ['📅 УЖЕ В ВИЗИТЕ', s.scheduled]]) {
    if (items.length) {
      out.push(title, ...items.map((i) => `• ${i.line}`), '');
    }
  }
  return out.join('\n').trim();
}

// ---------- /next ----------

/** Одна строка: ближайший поход (запланированный визит или предложение). */
export function nextLine(tests, visits, courses, results, today) {
  const byId = new Map(tests.map((t) => [t.id, t]));
  const options = [];
  for (const v of visits) {
    if (v.status === 'planned' && v.planned_date >= today) {
      const vt = v.tests.filter((i) => byId.has(i)).map((i) => byId.get(i));
      const p = new Proposal({ tests: vt, earliest: v.planned_date, proposed: v.planned_date });
      const where = v.branch ? `, ${v.branch}` : '';
      options.push([v.planned_date, `Ближайшее: визит ${dayName(v.planned_date)}${where}, ${testsPhrase(vt)}, ${money(p)}`]);
    }
  }
  for (const p of groupTests(tests, courses, results, today)) {
    const when = p.earliest <= today ? 'уже можно' : `не раньше ${fmt(p.earliest, true)}`;
    options.push([p.earliest, `Ближайшее: ${testsPhrase(p.tests)}, ${when}, ${money(p)}`]);
  }
  if (options.length) {
    return options.reduce((best, o) => (o[0] < best[0] ? o : best))[1];
  }
  const noTerm = tests.filter((t) => t.status === 'planned' && (t.timing_rule || {}).type === 'on_demand');
  if (noTerm.length) {
    return `Сроков нет. По решению врача: ${noTerm.length} — ${noTerm.map((t) => t.name).join(', ')}`;
  }
  return 'Назначенных анализов нет';
}

// ---------- предложение визита ----------

export function proposalText(p) {
  const n = p.tests.length;
  const head = n > 1
    ? `${n} ${plural(n, 'анализ', 'анализа', 'анализов')} можно сдать за один раз, ${money(p, false)}.`
    : `${p.tests[0].name}, ${money(p, false)}.`;
  const lines = [head];
  if (p.unknown_price.length) lines.push(unknownLine(p));
  lines.push(`Самая ранняя дата ${fmt(p.earliest)}. Поставить на ${dayName(p.proposed)}?`);
  lines.push(...p.tests.map((t) => `• ${t.name}` + (t.price ? ` — ${t.price} лей` : '')));
  lines.push(...p.constraint_lines, ...p.conflict_lines);
  return lines.join('\n');
}

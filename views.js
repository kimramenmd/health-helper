// Экраны приложения — как app/templates/*.html. Чистые функции: состояние + сегодня → HTML.
// Без встроенных style= и onclick= (их запрещает CSP): оформление — классами из style.css, поведение — в app.js.
import * as db from './db.js';
import { MAX_DATE, addDays, day, diffDays, fmt, maxDate, month, weekday, year } from './dates.js';
import { WEEKDAYS, WEEKDAYS_SHORT, groupTests, isWorkday } from './grouping.js';
import { html, raw } from './html.js';
import * as M from './meds.js';
import { getPrep, PREPS } from './prep.js';
import { resultDate, schedule } from './reminders.js';
import { evaluate } from './rules.js';
import { buildScreen, money, nextLine, testsPhrase } from './texts.js';

export const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября',
  'октября', 'ноября', 'декабря'];
export const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

// ---------- фильтры шаблонов ----------

export const short = (d) => fmt(d);
export const long = (d) => {
  const w = WEEKDAYS[weekday(d)];
  return `${w[0].toUpperCase()}${w.slice(1)}, ${day(d)} ${MONTHS_GEN[month(d) - 1]}`;
};
const wd = (d) => WEEKDAYS_SHORT[weekday(d)];
const mon = (d) => MONTHS_SHORT[month(d) - 1];
const dd = (d) => String(day(d)).padStart(2, '0');
const noPrice = (t) => t.price === null || t.price === undefined;

// ---------- иконки (как макрос icon в base.html) ----------

const ICONS = {
  plus: '<path d="M5 12h14M12 5v14"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  chev: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  warn: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  clip: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  tube: '<path d="M14.5 2v17.5a2.5 2.5 0 0 1-5 0V2"/><path d="M8.5 2h7"/><path d="M14.5 16h-5"/>',
  doc: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M8 13h8M8 17h5"/>',
  steth: '<path d="M11 2v2M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3Z"/><circle cx="12" cy="13" r="3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
};

export function icon(name, size = 22, sw = 2) {
  return raw(`<svg aria-hidden="true" width="${+size}" height="${+size}" viewBox="0 0 24 24" fill="none" `
    + `stroke="currentColor" stroke-width="${+sw}" stroke-linecap="round" stroke-linejoin="round">`
    + `${ICONS[name] || ''}</svg>`);
}

// ---------- каркас (base.html) ----------

const TABS = [
  ['meds', '#/', 'pill', 'Таблетки'],
  ['labs', '#/labs', 'tube', 'Анализы'],
  ['card', '#/card', 'doc', 'Карта'],
  ['doctors', '#/doctors', 'steth', 'Врачи'],
  ['more', '#/more', 'dots', 'Ещё'],
];

function page(title, tab, body, { cta = '', wrap = '' } = {}) {
  const tabs = TABS.map(([k, href, ic, label]) => html`<a href="${href}"${k === tab ? raw(' aria-current="page"') : ''}>${icon(ic, 24, 1.8)}${label}</a>`);
  return {
    title,
    html: String(html`<div class="wrap${wrap}">${body}</div>${cta}<nav class="tabs" aria-label="Разделы"><div class="in">${tabs}</div></nav>`),
  };
}

const flashes = (items) => (items || []).map((w) => html`<div class="flash">${w}</div>`);

// ---------- синхронизация: код от зашифрованной копии на сайте ----------

/** «Восстановить мои данные» — настоящая форма входа (имя + пароль): iPhone предложит сохранить код
 *  в «Паролях» (iCloud) и потом сам подставит его по Face ID. Поведение — в app.js (data-form="sync-code"). */
function syncForm() {
  return html`<form class="box" data-form="sync-code">
    <span class="lead"><b>Восстановить мои данные</b></span>
    <p class="note">Введите код — назначения и таблетки загрузятся с сайта (там они зашифрованы, без кода их не прочитать). iPhone предложит сохранить код в «Паролях».</p>
    <div class="field"><label for="sync-user">Имя</label><input id="sync-user" name="username" autocomplete="username" value="Здоровье" readonly></div>
    <div class="field"><label for="sync-code">Код</label><input id="sync-code" type="password" name="password" autocomplete="current-password" placeholder="Код из 12 букв и цифр" autocapitalize="off" autocorrect="off" spellcheck="false" required></div>
    <div class="flash sync-err" role="alert" hidden></div>
    <button class="btn" type="submit">Восстановить</button>
  </form>`;
}

/** Запасные способы загрузить данные — маленькими ссылками под формой кода. */
const seedLinks = () => html`<div class="between">
    <button class="linkbtn" type="button" data-act="paste-seed">Вставить мои данные</button>
    <button class="linkbtn" type="button" data-act="pick-seed">Выбрать файл</button>
  </div>`;

/** «2026-12-18T09:05:00Z» → «18.12 12:05» (время телефона). */
export function stamp(iso) {
  const d = new Date(iso || '');
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------- «Что сдать» (home.html) ----------

function why(t, cs, rs) {
  const r = evaluate(t.timing_rule, cs, rs);
  if ((t.timing_rule || {}).type === 'after_course_end') {
    const c = cs.get(t.timing_rule.course_id);
    if (c && c.end_date) {
      const plus = Object.hasOwn(t.timing_rule, 'plus_days') ? t.timing_rule.plus_days : 0;
      return `через ${plus} дня после курса «${c.name}» (до ${short(c.end_date)})`;
    }
  }
  return r.waiting_for;
}

function afterColon(line) {
  const i = line.indexOf(': ');
  return i >= 0 ? line.slice(i + 2) : '';
}

export function homeView({ state, today, flash, sync }) {
  const header = html`<header class="top">
  <div><small>${long(today)}</small><h1>Что сдать</h1></div>
  <a class="iconbtn" href="#/add" aria-label="Добавить назначение">${icon('plus')}</a>
</header>`;

  if (db.isEmpty(state)) {
    // Кода нет — главное здесь форма кода, файл и буфер — запасные ссылки. Код есть — данные придут сами.
    return page('Что сдать', 'labs', html`${header}<main class="stack">${flashes(flash)}
  <div class="empty">Данных пока нет. Загрузите файл с назначениями (JSON) — здесь появятся анализы, сроки и курсы лечения. Всё хранится только в этом телефоне.</div>
  ${sync ? html`<button class="btn" type="button" data-act="paste-seed">${icon('upload', 20)} Вставить мои данные</button>
  <button class="btn line" type="button" data-act="pick-seed">Выбрать файл</button>` : html`${syncForm()}
  ${seedLinks()}`}
  <p class="note">«Вставить» — данные, скопированные на Mac (общий буфер iPhone и Mac). Есть сохранённая копия? «Ещё» → «Восстановить из копии».</p>
</main>`);
  }

  const ts = db.tests(state);
  const cs = db.coursesMap(state);
  const rs = db.resultsMap(state);
  const screen = buildScreen(ts, cs, rs, today);
  const props = groupTests(ts, cs, rs, today);
  const byId = new Map(ts.map((t) => [t.id, t]));
  const upcoming = db.visits(state).filter((v) => v.status === 'planned' && v.planned_date >= today);

  let hero = '';
  if (upcoming.length) {
    const v = upcoming[0];
    const vt = v.tests.filter((i) => byId.has(i)).map((i) => byId.get(i));
    const days = diffDays(v.planned_date, today);
    hero = html`<a class="hero" href="#/visit/${v.id}">
    <div class="col6">
      <span class="lbl">${days === 0 ? 'Сегодня' : days === 1 ? 'Завтра' : `Через ${days} дн.`}</span>
      <span class="big">${long(v.planned_date)}, ${v.planned_time}</span>
      <span class="why">${testsPhrase(vt)}${v.branch ? ` · ${v.branch}` : ''}</span>
    </div>
    <span class="btn white">${icon('clip', 20)} Визит и подготовка</span>
  </a>`;
  } else if (props.length) {
    const p = props[0];
    const w = why(p.tests[0], cs, rs);
    const unknown = p.unknown_price.map((t) => t.name);
    hero = html`<section class="hero" aria-label="Ближайший поход">
    <div class="col6">
      <span class="lbl">Ближайший поход</span>
      <span class="big">${testsPhrase(p.tests)}</span>
      <span class="why">${p.earliest <= today ? 'Можно сдавать' : `Не раньше ${fmt(p.earliest, true)}`}${w ? ` — ${w}` : ''}</span>
    </div>
    <div class="chips">
      <span class="chip"><b>${money(p)}</b></span>
      ${unknown.length ? html`<span class="chip">+ ${unknown.join(', ').toLowerCase()}: цену уточнить</span>` : ''}
    </div>
    <a class="btn white" href="#/plan?ids=${p.tests.map((t) => t.id).join(',')}">${icon('cal', 20)} Запланировать визит</a>
  </section>`;
  }

  const price = (t) => (t.price ? `${t.price} лей` : '');
  const firstWhen = screen.waiting.length && screen.waiting[0].when !== MAX_DATE
    ? `. Первые анализы станут доступны ${short(screen.waiting[0].when)}` : '';

  const ready = html`<section class="sec">
    <h2>Готово к сдаче</h2>
    ${screen.ready.length
    ? html`<div class="list">${screen.ready.map((i) => html`
      <div class="row"><div class="main"><span class="t">${i.test.name}</span><span class="s">${afterColon(i.line)}</span></div>
      <span class="r">${price(i.test)}</span></div>`)}</div>`
    : html`<div class="empty">Пока ничего${firstWhen}.</div>`}
  </section>`;

  const scheduled = screen.scheduled.length ? html`<section class="sec">
    <h2>Уже в визите</h2>
    <div class="list">${screen.scheduled.map((i) => html`
      <a class="row" href="#/visit/${i.test.linked_visit_id}"><div class="main"><span class="t">${i.test.name}</span></div><span class="chev">${icon('chev', 20)}</span></a>`)}</div>
  </section>` : '';

  const waiting = screen.waiting.length ? html`<section class="sec">
    <h2>Ждём срока</h2>
    <div class="list">${screen.waiting.map((i) => html`
      <div class="row">
        ${i.when && i.when !== MAX_DATE ? html`<div class="date"><b>${dd(i.when)}</b><span>${mon(i.when)}</span></div>` : ''}
        <div class="main"><span class="t">${i.test.name}</span><span class="s">${afterColon(i.line)}</span></div>
        <span class="r">${price(i.test)}</span>
      </div>`)}</div>
  </section>` : '';

  const noTerm = screen.no_term.length ? html`<section class="sec">
    <h2>Без срока — по решению врача</h2>
    <div class="list">${screen.no_term.map((i) => html`
      <a class="row" href="#/doctors"><div class="main"><span class="t">${i.test.name}</span>
        <span class="s">${i.test.source === 'self' ? 'Попросить врача добавить' : i.test.prescribed_by}${i.test.price ? ` · ${i.test.price} лей` : ''}</span></div>
        <span class="chev">${icon('chev', 20)}</span></a>`)}</div>
  </section>` : '';

  const courses = [...cs.values()];
  const coursesSec = courses.length ? html`<section class="sec">
    <h2>Курсы лечения</h2>
    <div class="list">${courses.map((c) => html`
      <form class="row" data-form="course-end" data-id="${c.id}">
        <div class="main"><span class="t">${c.name}</span><span class="s">Конец курса — сроки анализов пересчитаются сами</span></div>
        <input type="date" name="end" value="${c.end_date || ''}" aria-label="Конец курса ${c.name}" class="dateinp" data-autosubmit>
      </form>`)}</div>
  </section>` : '';

  return page('Что сдать', 'labs', html`${header}
<main class="stack">
  ${flashes(flash)}
  ${hero}
  ${ready}
  ${scheduled}
  ${waiting}
  ${noTerm}
  ${coursesSec}
</main>`);
}

// ---------- «Один поход» (plan.html) ----------

export function workdaysFrom(start, n) {
  const out = [];
  let d = start;
  while (out.length < n) {
    if (isWorkday(d)) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

const priceCell = (t) => html`<span class="r${noPrice(t) ? ' price-q' : ''}">${noPrice(t) ? 'уточнить' : `${t.price} лей`}</span>`;

export function planView({ state, today }, params) {
  const byId = new Map(db.tests(state).map((t) => [t.id, t]));
  const chosen = (params.get('ids') || '').split(',').map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s) && byId.has(+s)).map((s) => byId.get(+s));
  if (!chosen.length) return { redirect: '#/labs' };
  const cs = db.coursesMap(state);
  const rs = db.resultsMap(state);
  const earliest = chosen.map((t) => evaluate(t.timing_rule, cs, rs).earliest || today).reduce(maxDate);
  const days = workdaysFrom(maxDate(earliest, today), 4);
  const constraints = chosen.filter((t) => t.lab_constraint).map((t) => `${t.name}: ${t.lab_constraint}`);
  const hormones = chosen.filter((t) => getPrep(t.prep_id) && getPrep(t.prep_id).before_time).map((t) => t.name);
  const total = chosen.reduce((s, t) => s + (t.price || 0), 0);
  const unknown = chosen.filter(noPrice);
  const same = new Set(chosen.map((t) => t.material)).size === 1;
  const n = chosen.length;
  const ewd = weekday(earliest);

  const body = html`<a class="back" href="#/labs">${icon('back', 24)} Анализы</a>
<form id="plan" data-form="plan" class="stack">
  <input type="hidden" name="ids" value="${chosen.map((t) => t.id).join(',')}">
  <div class="col6 px4">
    <h1 class="sm">${n > 1 ? `${n} ${n < 5 ? 'анализа' : 'анализов'} — за один раз` : chosen[0].name}</h1>
    <p class="muted lead">${same && n > 1 ? 'Всё сдаётся из одной порции. ' : ''}Самая ранняя дата — ${short(earliest)}${ewd >= 5 ? `, но это ${ewd === 5 ? 'суббота' : 'воскресенье'}` : ''}.</p>
  </div>

  <section class="sec">
    <h2>Когда идём</h2>
    <div class="pick">${days.map((d, i) => html`
      <input type="radio" name="day" id="d${i + 1}" value="${d}"${i === 0 ? raw(' checked') : ''}>
      <label for="d${i + 1}"><span>${wd(d)}</span><b>${short(d)}</b></label>`)}
    </div>
    <div class="grid2">
      <div class="field"><label for="at">Во сколько</label><input id="at" type="time" name="at" value="08:00"></div>
      <div class="field"><label for="other">Другая дата</label><input id="other" type="date" min="${earliest}" data-other-day></div>
    </div>
    <input type="radio" name="day" id="dx" value="" hidden>
  </section>

  <section class="sec">
    <h2>Где</h2>
    <div class="grid2">
      <div class="field"><label for="lab">Лаборатория</label><input id="lab" name="lab" placeholder="Например, Synevo"></div>
      <div class="field"><label for="branch">Филиал</label><input id="branch" name="branch" placeholder="Адрес"></div>
    </div>
  </section>

  ${constraints.map((c) => html`<div class="warn">${icon('warn', 20)}<span>${c}${n > constraints.length ? '. Остальные — в любом филиале, значит идём туда.' : ''}</span></div>`)}
  ${hormones.map((h) => html`<div class="warn">${icon('warn', 20)}<span>${h}: забор строго до 10:00.</span></div>`)}

  <div class="list">
    ${chosen.map((t) => html`<div class="row h48"><div class="main"><span class="f15">${t.name}</span></div>
      ${priceCell(t)}</div>`)}
    <div class="sum"><span>Итого</span><span>${total} лей${unknown.length ? ' + ?' : ''}</span></div>
  </div>
</form>`;
  const cta = html`<div class="cta"><div class="in">
  <button class="btn" type="submit" form="plan">${icon('cal', 20)} Поставить визит</button>
  <a class="btn ghost" href="#/labs">Отмена</a>
</div></div>`;
  return page('Один поход', 'labs', body, { cta, wrap: ' has-cta' });
}

// ---------- подготовка: пункты с отметками (_prep_items) ----------

export function prepItems(v, vt) {
  const preps = [];
  for (const t of vt) {
    const p = getPrep(t.prep_id);
    if (p && !preps.includes(p)) preps.push(p);
  }
  const d3 = addDays(v.planned_date, -3);
  const ahead = [];
  const morning = [];
  const bring = [];
  for (const p of preps) {
    p.buy_ahead.forEach((b, i) => ahead.push([`${p.id}-buy${i}`, `Купить ${b}`, '']));
    p.avoid_before.forEach((a, i) => {
      const when = a.days <= 1 ? 'накануне' : `с ${short(addDays(v.planned_date, -a.days))}`;
      ahead.push([`${p.id}-avoid${i}`, a.text, when]);
    });
    p.steps.forEach((s, i) => morning.push([`${p.id}-step${i}`, s, '']));
    p.bring.forEach((b, i) => {
      if (!bring.some((x) => x[1] === b)) bring.push([`${p.id}-bring${i}`, b, '']);
    });
  }
  const groups = [
    [`Заранее — с ${wd(d3).toLowerCase()} ${short(d3)}`, ahead],
    [`В день сдачи — ${wd(v.planned_date).toLowerCase()} ${short(v.planned_date)}`, morning],
    ['Взять с собой', bring],
  ];
  return groups.filter(([, items]) => items.length).map(([title, items]) => [title,
    items.map(([id, text, sub]) => ({ id, text, sub, done: Boolean((v.prep_done || {})[id]) }))]);
}

const LABELS = { d3: 'за 3 дня', eve: 'накануне', morning: 'утром', result: 'результаты' };

/** Лента напоминаний визита. Без сервера ничего не «отправляется»: после сдачи
 *  подготовительные напоминания зачёркнуты (как close_visit), остаётся «результаты». */
export function timeline(v, vt) {
  return schedule(v, vt).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((r) => ({
    date: r.at.split('T')[0],
    time: r.at.split('T')[1],
    label: LABELS[r.kind],
    state: v.status === 'done' && r.kind !== 'result' ? 'skipped' : 'waiting',
    body: r.text.split('\n')[0],
  }));
}

// ---------- визит (visit.html) ----------

function visitTests(state, v) {
  const byId = new Map(db.tests(state).map((t) => [t.id, t]));
  return v.tests.filter((i) => byId.has(i)).map((i) => byId.get(i));
}

const notFound = (what, back = '#/labs', backLabel = 'Анализы', tab = 'labs') => page(what, tab, html`<a class="back" href="${back}">${icon('back', 24)} ${backLabel}</a>
<main class="stack"><div class="empty">${what} не найден. Возможно, его удалили или отменили.</div></main>`);

export function visitView({ state, today }, visitId) {
  const v = db.visit(state, visitId);
  if (!v) return notFound('Визит');
  const vt = visitTests(state, v);
  const groups = prepItems(v, vt);
  const prepTotal = groups.reduce((s, g) => s + g[1].length, 0);
  const prepDone = groups.reduce((s, g) => s + g[1].filter((it) => it.done).length, 0);
  const tl = timeline(v, vt);
  const rdate = v.status === 'done' ? resultDate(v, vt) : null;
  const days = diffDays(v.planned_date, today);
  const total = vt.reduce((s, t) => s + (t.price || 0), 0);
  const unknown = vt.filter(noPrice);
  const constraints = vt.filter((t) => t.lab_constraint);
  const kicker = v.status === 'done' ? `Сдано ${short(v.done_date)}` : days === 0 ? 'Сегодня' : days === 1 ? 'Завтра'
    : days > 1 ? `Через ${days} дн.` : 'Дата прошла — отметьте, сдали ли';

  const body = html`<div class="between center">
  <a class="back" href="#/labs">${icon('back', 24)} Анализы</a>
</div>
<main class="stack">
  <div class="col6 px4">
    <span class="kicker">${kicker}</span>
    <h1 class="sm">${long(v.planned_date)}, ${v.planned_time}</h1>
  </div>

  ${rdate ? html`<div class="flash ok">Результаты ожидаются ${short(rdate)}. В этот день напомню проверить.</div>` : ''}

  <div class="list">
    <div class="row al-top">
      <span class="accentc">${icon('pin')}</span>
      <div class="main"><span class="t">${v.lab_name || 'Лаборатория не указана'}${v.branch ? `, ${v.branch}` : ''}</span>
        <span class="s">${constraints.map((t) => `${t.name}: ${t.lab_constraint}. `).join('')}${v.lab_name ? '' : 'Укажите в «Перенести / изменить».'}</span></div>
    </div>
    ${vt.map((t) => html`<div class="row h48"><div class="main"><span class="f15">${t.name}</span></div>
      ${priceCell(t)}</div>`)}
    <div class="sum"><span>Итого</span><span>${total} лей${unknown.length ? ' + ?' : ''}</span></div>
  </div>

  ${v.status === 'planned' ? html`<a class="list" href="#/visit/${v.id}/prep"><div class="row">
    <span class="date">${icon('clip')}</span>
    <div class="main"><span class="t b6">Подготовка</span><span class="s">Сделано ${prepDone} из ${prepTotal}</span></div>
    <span class="chev">${icon('chev', 20)}</span></div></a>` : ''}

  ${tl.length ? html`<section class="sec">
    <h2>Напоминания</h2>
    <div class="box tlbox">${tl.map((r) => html`
      <div class="tl${r.state === 'skipped' ? ' skip' : ''}">
        <div class="dot"><i></i><u></u></div>
        <div class="tx"><span class="w">${wd(r.date)} ${short(r.date)}, ${r.time} — ${r.label}</span>
          <span class="b">${r.body}</span></div>
      </div>`)}
    </div>
    <a class="btn line" id="ics" data-ics="${v.id}" role="button">${icon('cal', 20)} Добавить в Календарь</a>
    <a class="note link" id="ics-alt" hidden>Не открылось? Скачать файл visit.ics</a>
    <p class="note">Напоминания ставит Календарь iPhone: нажмите «Добавить в Календарь», затем «Добавить всё». Сработают без интернета и дойдут до часов. Перенесли визит — добавьте ещё раз и удалите старые события в Календаре.</p>
  </section>` : ''}

  ${v.status === 'planned' ? html`<details class="more">
    <summary class="btn line">Перенести / изменить</summary>
    <form class="sheet" data-form="visit-move" data-id="${v.id}">
      <div class="grid2">
        <div class="field"><label for="mday">Дата</label><input id="mday" type="date" name="day" value="${v.planned_date}" required></div>
        <div class="field"><label for="mat">Время</label><input id="mat" type="time" name="at" value="${v.planned_time}"></div>
      </div>
      <div class="grid2">
        <div class="field"><label for="mlab">Лаборатория</label><input id="mlab" name="lab" value="${v.lab_name}"></div>
        <div class="field"><label for="mbr">Филиал</label><input id="mbr" name="branch" value="${v.branch}"></div>
      </div>
      <button class="btn" type="submit">Сохранить</button>
    </form>
  </details>
  <details class="more">
    <summary class="btn ghost warnc">Отменить визит</summary>
    <form class="sheet" data-form="visit-cancel" data-id="${v.id}">
      <p class="lead">Анализы вернутся в «Что сдать», напоминания удалятся.</p>
      <button class="btn danger" type="submit">Да, отменить визит</button>
    </form>
  </details>` : ''}
</main>`;
  const cta = v.status === 'planned' ? html`<form class="cta" data-form="visit-done" data-id="${v.id}"><div class="in">
  <button class="btn" type="submit">${icon('check', 20)} Сдал — жду результаты</button>
</div></form>` : '';
  return page(`Визит ${short(v.planned_date)}`, 'labs', body, { cta, wrap: ' has-cta' });
}

// ---------- подготовка (prep.html) ----------

export function prepView({ state }, visitId) {
  const v = db.visit(state, visitId);
  if (!v) return notFound('Визит');
  const vt = visitTests(state, v);
  const groups = prepItems(v, vt);
  const titles = [];
  for (const t of vt) {
    const p = getPrep(t.prep_id);
    if (p && !titles.includes(p.title)) titles.push(p.title);
  }
  const total = groups.reduce((s, g) => s + g[1].length, 0);
  const done = groups.reduce((s, g) => s + g[1].filter((it) => it.done).length, 0);
  const body = html`<a class="back" href="#/visit/${v.id}">${icon('back', 24)} Визит ${short(v.planned_date)}</a>
<main class="stack">
  <div class="col6 px4">
    <h1 class="sm">Подготовка${titles.length === 1 ? `: ${titles[0].toLowerCase()}` : ''}</h1>
    <span class="muted f15">Сделано <b id="cnt">${done}</b> из ${total}. Отмечайте по ходу.</span>
  </div>
  ${groups.map(([title, items]) => html`<section class="sec">
    <h2>${title}</h2>
    <div class="list">${items.map((it) => html`
      <button type="button" class="check${it.done ? ' on' : ''}" data-prep="${it.id}" data-visit="${v.id}" aria-pressed="${it.done ? 'true' : 'false'}">
        <span class="c">${icon('check', 14, 3)}</span>
        <span class="col2"><span class="t">${it.text}</span>${it.sub ? html`<span class="s">${it.sub}</span>` : ''}</span>
      </button>`)}
    </div>
  </section>`)}
  <p class="note">Если врач или лаборатория скажут иначе — слушайте их.</p>
</main>`;
  return page('Подготовка', 'labs', body);
}

// ---------- врачи (doctors.html) ----------

export function doctorsView({ state, today }) {
  const ts = db.tests(state);
  const steps = db.nextSteps(state);
  const ask = ts.filter((t) => t.status === 'planned' && (t.timing_rule || {}).type === 'on_demand');
  const groups = new Map();
  for (const t of ts) {
    if (t.status === 'cancelled') continue;
    const who = t.prescribed_by || 'Без врача';
    const key = JSON.stringify([who, t.prescribed_date]);
    if (!groups.has(key)) groups.set(key, { who, when: t.prescribed_date, items: [] });
    groups.get(key).items.push(t);
  }
  const rx = [...groups.values()].sort((a, b) => {
    const ka = a.when || '0000-00-00';
    const kb = b.when || '0000-00-00';
    return ka < kb ? 1 : ka > kb ? -1 : 0;
  });

  const body = html`<header class="top"><div><h1>Врачи</h1></div></header>
<main class="stack">
  ${steps.length ? html`<section class="sec">
    <h2>Дальнейшие шаги</h2>
    <div class="list">${steps.map((s) => html`
      <form class="row al-top" data-form="step" data-id="${s.id}">
        <button type="submit" class="check mini${s.done ? ' on' : ''}" aria-label="${s.done ? 'Вернуть' : 'Сделано'}: ${s.title}"><span class="c">${icon('check', 14, 3)}</span></button>
        <div class="main"><span class="t${s.done ? ' struck' : ''}">${s.title}</span>
          ${s.approx || s.note ? html`<span class="s">${s.approx}${s.approx && s.note ? ' · ' : ''}${s.note}</span>` : ''}</div>
      </form>`)}
    </div>
  </section>` : ''}

  ${ask.length ? html`<section class="sec">
    <h2>Спросить на приёме</h2>
    <div class="list">${ask.map((t) => html`
      <div class="row col">
        <div class="between"><span class="t">${t.name}</span>${t.price ? html`<span class="r">${t.price} лей</span>` : ''}</div>
        <span class="s">${t.source === 'self' ? 'Врач не назначал — хочу попросить.'
    : `${t.prescribed_by}${t.prescribed_date ? `, ${short(t.prescribed_date)}` : ''}. Срок — по решению врача.`}</span>
        ${t.note ? html`<div class="warn">${icon('info', 18)}<span>${t.note}</span></div>` : ''}
        <details class="more"><summary class="btn line h44">Врач назначил — поставить дату</summary>
          <form class="sheet flat" data-form="test-date" data-id="${t.id}">
            <div class="field"><label for="fd${t.id}">Сдать не раньше</label><input id="fd${t.id}" type="date" name="day" value="${today}" required></div>
            <button class="btn h44" type="submit">Поставить</button>
          </form></details>
        <form data-form="test-status" data-id="${t.id}"><input type="hidden" name="status" value="cancelled">
          <button class="btn ghost h40 mutedc" type="submit">Не нужно — убрать</button></form>
      </div>`)}
    </div>
  </section>` : ''}

  <section class="sec">
    <h2>Назначения</h2>
    <div class="list">${rx.map((g) => html`
      <div class="row al-top">
        <div class="main"><span class="t">${g.who}</span><span class="s">${g.items.map((t) => t.name).join(', ')}</span></div>
        <span class="r">${g.when ? short(g.when) : ''}</span>
      </div>`)}
    </div>
  </section>
</main>`;
  return page('Врачи', 'doctors', body);
}

// ---------- новое назначение (add.html) ----------

export function addView({ state, today }) {
  const courses = [...db.coursesMap(state).values()];
  const doctors = [...new Set(db.tests(state).map((t) => t.prescribed_by).filter(Boolean))].sort();
  // items: [id, value, label]; отмечен первый или тот, чьё value === checked
  const pills = (name, items, checked = null) => items.map(([id, value, label], i) => html`
    <input type="radio" name="${name}" id="${id}" value="${value}"${(checked === null ? i === 0 : value === checked) ? raw(' checked') : ''}><label for="${id}">${label}</label>`);
  const kinds = [['lab', 'Анализ'], ['imaging', 'УЗИ / МРТ'], ['consult', 'Приём врача'], ['procedure', 'Процедура']]
    .map(([k, l]) => [`k${k}`, k, l]);
  const mats = db.MATERIALS.map((m, i) => [`m${i + 1}`, m, m === 'инструментальное' ? 'без материала' : m]);
  const rules = [['after_course_end', 'После курса'], ['fixed_date', 'В дату'], ['interval_from', 'Через N месяцев'],
    ['after_result', 'Если прошлый вне нормы'], ['on_demand', 'Когда врач скажет']].map(([k, l]) => [`r${k}`, k, l]);

  const body = html`<a class="back" href="#/labs">${icon('back', 24)} Отмена</a>
<form id="f" data-form="add-test" class="stack">
  <h1 class="sm px4">Новое назначение</h1>
  <div class="flash" id="err" hidden></div>
  <div class="field"><label for="name">Что назначили</label><input id="name" name="name" required placeholder="Например, Кальпротектин"></div>
  <div class="grid2">
    <div class="field"><label for="code">Код лаборатории</label><input id="code" name="code" placeholder="FEC05"></div>
    <div class="field"><label for="price">Цена, лей</label><input id="price" name="price" inputmode="numeric"></div>
  </div>
  <div class="field"><span class="lab">Что это</span><div class="pills">
    ${pills('kind', kinds)}
  </div></div>
  <div class="field"><span class="lab">Материал</span><div class="pills">
    ${pills('material', mats)}
  </div></div>
  <div class="grid2">
    <div class="field"><label for="who">Кто назначил</label><input id="who" name="prescribed_by" list="docs" placeholder="Гастроэнтеролог">
      <datalist id="docs">${doctors.map((d) => html`<option value="${d}">`)}</datalist></div>
    <div class="field"><label for="pd">Дата</label><input id="pd" type="date" name="prescribed_date" value="${today}"></div>
  </div>

  <div class="field"><span class="lab">Когда сдавать</span><div class="pills">
    ${pills('rule', rules, 'on_demand')}
  </div></div>
  <div class="box rule" data-r="after_course_end" hidden>
    <div class="grid2">
      <div class="field"><label for="course">Курс</label><select id="course" name="course_id">${courses.map((c) => html`<option value="${c.id}">${c.name}${c.end_date ? ` — до ${short(c.end_date)}` : ''}</option>`)}</select></div>
      <div class="field"><label for="plus">Дней без препарата</label><input id="plus" name="plus_days" value="3" inputmode="numeric"></div>
    </div>
    <span class="note">Нет нужного курса? Добавьте ниже.</span>
  </div>
  <div class="box rule" data-r="fixed_date" hidden><div class="field"><label for="fx">Дата</label><input id="fx" type="date" name="fixed"></div></div>
  <div class="box rule" data-r="interval_from" hidden>
    <div class="field"><label for="anc">От какой даты считать</label><input id="anc" type="date" name="anchor" value="${today}"></div>
    <div class="grid2">
      <div class="field"><label for="mmin">Через, мес.</label><input id="mmin" name="months_min" value="3" inputmode="numeric"></div>
      <div class="field"><label for="mmax">Не позже, мес.</label><input id="mmax" name="months_max" inputmode="numeric" placeholder="необязательно"></div>
    </div>
  </div>
  <div class="box rule" data-r="after_result" hidden>
    <div class="grid2">
      <div class="field"><label for="dep">Код прошлого анализа</label><input id="dep" name="dep_code" placeholder="BIO11"></div>
      <div class="field"><label for="cond">Условие</label><input id="cond" name="condition" placeholder="value >= 5.7 или flag == high"></div>
    </div>
  </div>

  <div class="grid2">
    <div class="field"><label for="prep">Подготовка</label><select id="prep" name="prep_id"><option value="">нет</option>${[...PREPS.values()].map((p) => html`<option value="${p.id}">${p.title}</option>`)}</select></div>
    <div class="field"><label for="ta">Готовность, дней</label><input id="ta" name="turnaround" inputmode="numeric"></div>
  </div>
  <div class="field"><label for="cons">Ограничение филиала</label><input id="cons" name="constraint" placeholder="Например: только Testemiţanu 21, до 11:00"></div>
  <div class="field"><label for="note">Заметка</label><textarea id="note" name="note"></textarea></div>
  <input type="hidden" name="source" value="doctor">
</form>
<details class="more mt24"><summary class="btn ghost">Добавить курс лечения</summary>
  <form class="sheet" data-form="add-course">
    <div class="grid2">
      <div class="field"><label for="cn">Препарат</label><input id="cn" name="name" required></div>
      <div class="field"><label for="ce">Последний день</label><input id="ce" type="date" name="end"></div>
    </div>
    <button class="btn" type="submit">Добавить курс</button>
  </form></details>`;
  const cta = html`<div class="cta"><div class="in"><button class="btn" type="submit" form="f">Добавить</button></div></div>`;
  return page('Новое назначение', 'labs', body, { cta, wrap: ' has-cta' });
}

// ---------- карта: документы (card.html) ----------

export function cardView({ state, today, flash }) {
  const docs = db.documents(state);
  const years = new Map();
  for (const d of docs) {
    const y = year(d.doc_date || today);
    if (!years.has(y)) years.set(y, []);
    years.get(y).push(d);
  }
  const sorted = [...years.entries()].sort((a, b) => b[0] - a[0]);
  const empty = !docs.length;
  const kinds = Object.entries(db.DOC_KINDS);
  const body = html`<header class="top"><div><small>Вся история здоровья</small><h1>Карта</h1></div></header>
<main class="stack">
  ${flashes(flash)}
  <details class="more"${empty ? raw(' open') : ''}>
    <summary class="btn">${icon('camera', 20)} Добавить документ или фото</summary>
    <form class="sheet" data-form="doc-upload">
      <div class="field"><label for="file">Файл: PDF, фото бланка, заключение МРТ</label><input id="file" type="file" name="file" accept="application/pdf,image/*,.dcm,.zip" required class="fileinp"></div>
      <div class="field"><span class="lab">Что это</span><div class="pills">${kinds.map(([k, l], i) => html`
        <input type="radio" name="kind" id="k${k}" value="${k}"${i === 0 ? raw(' checked') : ''}><label for="k${k}">${l}</label>`)}</div></div>
      <div class="grid2">
        <div class="field"><label for="title">Название</label><input id="title" name="title" placeholder="МРТ шеи"></div>
        <div class="field"><label for="dd">Дата</label><input id="dd" type="date" name="doc_date" value="${today}"></div>
      </div>
      <div class="field"><label for="note">Заметка</label><input id="note" name="note" placeholder="Что сказал врач"></div>
      <button class="btn" type="submit">Сохранить в карту</button>
      <p class="note">Файлы хранятся только в этом телефоне. Чтение цифр из бланков — на следующем шаге.</p>
    </form>
  </details>

  ${empty ? html`<div class="empty">Пока пусто. Добавьте заключения, выписки и прошлые анализы — появится история по годам.</div>` : ''}

  ${sorted.map(([y, list]) => html`<section class="sec">
    <h2>${y}</h2>
    <div class="list">${list.map((d) => html`
      <a class="row" href="#/doc/${d.id}">
        ${d.doc_date ? html`<div class="date"><b>${dd(d.doc_date)}</b><span>${mon(d.doc_date)}</span></div>` : ''}
        <div class="main"><span class="t">${d.title}</span><span class="s">${Object.hasOwn(db.DOC_KINDS, d.kind) ? db.DOC_KINDS[d.kind] : 'Другое'}${d.note ? ` · ${d.note}` : ''}</span></div>
        <span class="chev">${icon('chev', 20)}</span></a>`)}
    </div>
  </section>`)}
</main>`;
  return page('Карта', 'card', body);
}

/** Просмотр документа внутри приложения: картинка или PDF + «Поделиться» (файл подставляет app.js). */
export function docView({ state }, docId) {
  const d = db.document(state, docId);
  if (!d) return notFound('Документ', '#/card', 'Карта', 'card');
  const kind = Object.hasOwn(db.DOC_KINDS, d.kind) ? db.DOC_KINDS[d.kind] : 'Другое';
  const meta = [kind, d.doc_date ? fmt(d.doc_date, true) : '', d.note].filter(Boolean).join(' · ');
  const body = html`<a class="back" href="#/card">${icon('back', 24)} Карта</a>
<main class="stack">
  <div class="col6 px4">
    <h1 class="sm">${d.title}</h1>
    <span class="muted f15">${meta}</span>
  </div>
  <div class="docview" id="docview" data-doc="${d.id}"><div class="empty">Открываю файл…</div></div>
  <button class="btn line" type="button" id="doc-share" hidden>Поделиться или сохранить в «Файлы»</button>
  <a class="btn ghost" id="doc-open" target="_blank" rel="noopener" hidden>Открыть в новой вкладке</a>
</main>`;
  return page(d.title, 'card', body);
}

// ---------- «Ещё» (settings.html) ----------

export function moreView({ state, today, flash, sync }) {
  const line = db.isEmpty(state) ? 'Данных пока нет'
    : nextLine(db.tests(state), db.visits(state), db.coursesMap(state), db.resultsMap(state), today);
  const when = stamp(state.seed_updated);
  const body = html`<header class="top"><div><h1>Ещё</h1></div></header>
<main class="stack">
  ${flashes(flash)}
  <section class="sec">
    <h2>Быстрый ответ</h2>
    <div class="list"><div class="row"><div class="main"><span class="t">Что ближайшее</span><span class="s" id="next">${line}</span></div></div></div>
  </section>
  <section class="sec">
    <h2>Синхронизация</h2>
    ${sync ? html`<div class="box">
      <span class="lead">Включена · ${when ? `обновлено ${when}` : 'данные с сайта ещё не загружались'}</span>
      <button class="btn line" type="button" data-act="sync-now">Обновить сейчас</button>
      <button class="linkbtn" type="button" data-act="sync-forget">Ввести другой код</button>
      <p class="note">Данные пропали из телефона — вернутся сами при следующем открытии с интернетом. Отметки «выпил» и документы «Карты» при обновлении остаются.</p>
    </div>` : syncForm()}
  </section>
  <section class="sec">
    <h2>Мои данные</h2>
    <div class="box">
      <button class="btn" type="button" data-act="pick-seed">${icon('upload', 20)} Загрузить мои данные</button>
      <button class="btn line" type="button" data-act="paste-seed">Вставить мои данные</button>
      <button class="btn line" type="button" data-act="backup">${icon('download', 20)} Сохранить копию</button>
      <div class="col6" id="backup-ready" hidden>
        <a class="btn" id="backup-link" download>${icon('download', 20)} Скачать копию</a>
        <button class="btn line" type="button" id="backup-share" hidden>Отправить или сохранить в «Файлы»</button>
      </div>
      <button class="btn line" type="button" data-act="pick-backup">Восстановить из копии</button>
      <p class="note">«Загрузить мои данные» — файл с назначениями (JSON). «Сохранить копию» — всё сразу, вместе с документами из «Карты»; храните её в «Файлах» или iCloud.</p>
    </div>
  </section>
  <section class="sec">
    <h2>Напоминания</h2>
    <div class="box"><span class="lead">Напоминания ставит Календарь iPhone: для таблеток — на экране «Таблетки», для анализов — в визите, кнопка «Добавить в Календарь».</span></div>
  </section>
  <p class="note">Данные лежат в этом телефоне, телефон их никуда не отправляет. С синхронизацией назначения и таблетки ещё и на сайте — зашифрованные, без кода их не прочитать. Документы «Карты» — только в телефоне: если удалить приложение с экрана «Домой», они удалятся вместе с ним — заранее сохраните копию.</p>
</main>`;
  return page('Ещё', 'more', body);
}

// ---------- таблетки ----------

const hhmm = (dt) => (String(dt || '').split('T')[1] || '').slice(0, 5);
const cap1 = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const hasInside = (p) => p.meds.some((m) => !M.isOutside(m));
const doneWord = (p) => (hasInside(p) ? 'Выпито' : 'Сделано');
const takeWord = (p) => (!hasInside(p) ? 'Сделал' : p.meds.length > 1 ? 'Выпил всё' : 'Выпил');
const partName = (p) => `${M.SLOT_NAMES[p.slot]}${p.part === 'before' ? ' · до еды' : ''}`;
const STATUS = { now: 'Сейчас', ahead: 'Впереди', missed: 'Пропущено' };

const partInputs = (p) => html`<input type="hidden" name="date" value="${p.date}"><input type="hidden" name="slot" value="${p.slot}"><input type="hidden" name="part" value="${p.part}">`;

function medItem(m) {
  const food = M.foodText(m);
  return html`<li><b>${m.name}</b><span>${M.doseText(m)}${food ? ` · ${food}` : ''}</span></li>`;
}

/** Подгруппа в карточке «Сейчас»: время и подпись, что пить, своя кнопка. */
function heroPart(p, canTake) {
  const inside = p.meds.filter((m) => !M.isOutside(m));
  const outside = p.meds.filter(M.isOutside);
  return html`<div class="part${p.status === 'taken' ? ' done' : ''}">
    <span class="cap">${p.time} · ${M.partCaption(p)}</span>
    ${inside.length ? html`<ul class="items">${inside.map(medItem)}</ul>` : ''}
    ${outside.length ? html`<ul class="items">${inside.length ? html`<li class="sub">Наружно</li>` : ''}${outside.map(medItem)}</ul>` : ''}
    ${p.status === 'taken' ? html`<form class="taken" data-form="med-untake">${partInputs(p)}
      <span>${icon('check', 18, 2.5)} ${doneWord(p)} в ${hhmm(p.taken_at)}</span>
      <button class="linkbtn" type="submit">отменить</button></form>`
    : canTake ? html`<form data-form="med-take">${partInputs(p)}
      <button class="btn white" type="submit">${icon('check', 20)} ${takeWord(p)}</button></form>` : ''}
  </div>`;
}

/** Строки лекарства в «Курсах»: как пить, сколько осталось, запас. */
function medLines(m, st) {
  const n = m.slots.length;
  const food = M.foodText(m);
  const how = M.isOutside(m) ? `Наружно · ${M.timesWord(n)} · ${M.doseText(m)}`
    : `${M.timesWord(n)} ${m.dose_qty === null ? `· ${m.dose_unit}` : M.qtyEach(m.dose_qty, m.dose_unit)}${food ? ` · ${food}` : ''}`;
  let left;
  if (st.state === 'done') {
    left = `Курс закончился ${short(st.end)}`;
  } else if (!st.end) {
    left = st.state === 'future' ? `Начнём ${short(st.from)} · бессрочно` : 'Бессрочно';
  } else if (st.intakes === 0) {
    left = 'Сегодня последний день — всё выпито';
  } else {
    const head = st.state === 'future'
      ? `Начнём ${short(st.from)} · ${M.daysWord(st.days)} (до ${short(st.end)})`
      : `${cap1(M.leftWord(st.days))} ${M.daysWord(st.days)} (до ${short(st.end)})`;
    left = [head, st.intakes !== null ? M.intakesWord(st.intakes) : '', st.pieces !== null ? M.qty(st.pieces, m.dose_unit) : '']
      .filter(Boolean).join(' · ');
  }
  let stock = null;
  if (st.stock && st.state !== 'done') {
    const have = M.qty(m.stock, m.dose_unit);
    if (!st.stock.left) stock = { warn: true, text: 'Запас кончился — купить' };
    else if (st.end && st.stock.short) stock = { warn: true, text: `Запаса хватит до ${short(st.stock.until)} — докупить ${M.qty(st.stock.short, m.dose_unit)}` };
    else if (st.end) stock = { warn: false, text: `Запас ${have} — хватит до конца курса` };
    else stock = { warn: false, text: `Запас ${have} — хватит до ${short(st.stock.until)}` };
  }
  return { how, left, stock };
}

export function medsView({ state, today, now, flash, sync }) {
  const at = now || `${today}T09:00`;
  const header = html`<header class="top">
  <div><small>${long(today)}</small><h1>Таблетки</h1></div>
  <a class="iconbtn" href="#/med/new" aria-label="Добавить лекарство">${icon('plus')}</a>
</header>`;
  if (!state.meds.length) {
    // Кода нет — первым делом форма «Восстановить мои данные» (данные с сайта), добавить вручную — ниже.
    return page('Таблетки', 'meds', html`${header}<main class="stack">${flashes(flash)}
  <div class="empty">Здесь будет график лекарств: что и сколько пить утром, днём и вечером, сколько дней осталось — и напоминания в Календаре iPhone.</div>
  ${sync ? '' : html`${syncForm()}
  ${seedLinks()}`}
  <a class="btn${sync ? '' : ' line'}" href="#/med/new">${icon('plus', 20)} Добавить лекарство</a>
  <p class="note">Есть файл со списком лекарств? «Ещё» → «Вставить мои данные».</p>
</main>`);
  }

  const next = M.nextIntake(state, at);
  const plan = M.dayPlan(state, at);
  let hero;
  if (next) {
    const parts = M.dayPlan(state, at, next.date).filter((p) => p.slot === next.slot);
    const canTake = next.date <= today;
    const lbl = next.kind === 'now' ? 'Сейчас' : next.date === today ? 'Следующий приём'
      : next.date === addDays(today, 1) ? 'Завтра' : `Следующий приём — ${short(next.date)}`;
    const last = plan.filter((p) => p.status === 'taken' && !(p.date === next.date && p.slot === next.slot)).at(-1);
    hero = html`<section class="hero" aria-label="Приём лекарств">
    <div class="col6">
      <span class="lbl">${lbl}</span>
      <span class="big">${M.SLOT_NAMES[next.slot]} · ${next.time}</span>
      <span class="why">${M.partSummary(parts.flatMap((p) => p.meds))}</span>
    </div>
    ${parts.map((p) => heroPart(p, canTake))}
    ${last ? html`<form class="taken" data-form="med-untake">${partInputs(last)}
      <span>${icon('check', 18, 2.5)} ${partName(last)}: ${doneWord(last).toLowerCase()} в ${hhmm(last.taken_at)}</span>
      <button class="linkbtn" type="submit">отменить</button></form>` : ''}
  </section>`;
  } else {
    hero = html`<div class="empty">По графику сейчас пить нечего: курсы закончились. Новое лекарство — кнопка «+».</div>`;
  }

  const todaySec = html`<section class="sec">
    <h2>Сегодня</h2>
    ${plan.length ? html`<div class="list">${plan.map((p) => html`
      <form class="row st-${p.status}" data-form="${p.status === 'taken' ? 'med-untake' : 'med-take'}">${partInputs(p)}
        <div class="date tm"><b>${p.time}</b></div>
        <div class="main"><span class="t">${partName(p)} · ${M.partSummary(p.meds)}</span>
          <span class="s">${p.meds.map((m) => m.name).join(', ')}</span>
          <span class="s st">${p.status === 'taken' ? `${doneWord(p)} в ${hhmm(p.taken_at)}` : STATUS[p.status]}</span></div>
        <button class="btn sm ${p.status === 'taken' ? 'ghost' : 'line'}" type="submit" aria-label="${p.status === 'taken' ? 'Отменить отметку' : takeWord(p)}: ${partName(p)}">${p.status === 'taken' ? 'Отменить' : hasInside(p) ? 'Выпил' : 'Сделал'}</button>
      </form>`)}</div>` : html`<div class="empty">Сегодня по графику приёмов нет.</div>`}
  </section>`;

  const order = { active: 0, future: 1, done: 2 };
  const rows = state.meds.filter(M.isScheduled).map((m) => ({ m, st: M.medStatus(state, m, today) }))
    .sort((a, b) => order[a.st.state] - order[b.st.state] || a.m.id - b.m.id);
  const coursesSec = rows.length ? html`<section class="sec">
    <h2>Курсы</h2>
    <div class="list">${rows.map(({ m, st }) => {
    const l = medLines(m, st);
    return html`
      <a class="row al-top${st.state === 'done' ? ' faded' : ''}" href="#/med/${m.id}">
        <div class="main"><span class="t">${m.name}</span>
          <span class="s">${l.how}</span>
          <span class="s">${l.left}</span>
          ${m.end_note && st.state !== 'done' ? html`<span class="s small">${m.end_note}</span>` : ''}
          ${l.stock ? html`<span class="s${l.stock.warn ? ' warnink' : ''}">${l.stock.warn ? icon('warn', 14) : ''}${l.stock.text}</span>` : ''}
        </div>
        <span class="chev">${icon('chev', 20)}</span></a>`;
  })}</div>
  </section>` : '';

  const asNeeded = state.meds.filter((m) => !M.isScheduled(m));
  const asNeededSec = asNeeded.length ? html`<section class="sec">
    <h2>По мере надобности</h2>
    <div class="list">${asNeeded.map((m) => {
    const end = M.medEnd(state, m);
    return html`
      <a class="row al-top" href="#/med/${m.id}">
        <div class="main"><span class="t">${m.name}</span>
          <span class="s">${M.isOutside(m) ? 'Наружно · ' : ''}${M.doseText(m)}${end ? ` · до ${short(end)}` : ''}</span>
          ${m.end_note ? html`<span class="s small">${m.end_note}</span>` : ''}
          ${m.note ? html`<span class="s">${m.note}</span>` : ''}
        </div>
        <span class="chev">${icon('chev', 20)}</span></a>`;
  })}</div>
  </section>` : '';

  const segs = M.medSegments(state, at);
  const remind = segs.length ? html`<section class="sec">
    <h2>Напоминания</h2>
    <a class="btn line" id="ics" data-ics="meds" role="button">${icon('bell', 20)} Добавить в Календарь</a>
    <a class="note link" id="ics-alt" hidden>Не открылось? Скачать файл tabletki.ics</a>
    <p class="note">Календарь iPhone напомнит в момент каждого приёма, что и сколько пить, — без интернета и на часах. Изменили таблетки — добавьте в Календарь ещё раз и удалите старые события.${segs.some((s) => s.capped) ? ` Напоминания ставятся на 3 месяца, до ${short(addDays(today, M.ICS_DAYS - 1))}: добавьте ещё раз через 3 месяца.` : ''}</p>
  </section>` : '';

  const times = M.SLOTS.map((s) => M.slotTime(state, s));
  const timesSec = html`<details class="more">
    <summary class="btn ghost">Время приёмов: ${times.join(' · ')}</summary>
    <form class="sheet" data-form="med-slots">
      <div class="grid2">${M.SLOTS.map((s) => html`
        <div class="field"><label for="t-${s}">${M.SLOT_NAMES[s]}</label><input id="t-${s}" type="time" name="${s}" value="${M.slotTime(state, s)}" required></div>`)}
      </div>
      <button class="btn" type="submit">Сохранить время</button>
      <p class="note">«До еды» напомнит раньше на столько минут, сколько указано у лекарства (обычно 30). Поменяли время — добавьте напоминания в Календарь ещё раз.</p>
    </form>
  </details>`;

  return page('Таблетки', 'meds', html`${header}
<main class="stack">
  ${flashes(flash)}
  ${hero}
  ${todaySec}
  ${coursesSec}
  ${asNeededSec}
  ${remind}
  ${timesSec}
</main>`);
}

/** Добавить или изменить лекарство. Удаление — через свою панель подтверждения. */
export function medFormView({ state, today, flash }, medId) {
  const m = medId === null ? null : db.med(state, medId);
  if (medId !== null && !m) return notFound('Препарат', '#/', 'Таблетки', 'meds');
  const v = m || {
    name: '', route: 'inside', dose_qty: 1, dose_unit: 'таблетка', slots: ['morning'], food: 'any', food_min: null,
    start_date: today, end_note: '', course_id: null, stock: null, note: '',
  };
  const end = m ? M.medEnd(state, m) : null;
  const courses = [...db.coursesMap(state).values()];
  const num = (x) => (x === null || x === undefined ? '' : M.fmtQty(x));
  const on = (x) => (x ? raw(' checked') : '');

  const body = html`<a class="back" href="#/">${icon('back', 24)} Таблетки</a>
<form id="mf" data-form="med-save"${m ? html` data-id="${m.id}"` : ''} class="stack">
  <h1 class="sm px4">${m ? m.name : 'Новое лекарство'}</h1>
  <div class="flash" id="err" hidden></div>
  ${flashes(flash)}
  <div class="field"><label for="mn">Название</label><input id="mn" name="name" required value="${v.name}" placeholder="Например, Витамин D"></div>
  <div class="field"><span class="lab">Как</span><div class="pills big">${Object.entries(M.ROUTES).map(([k, l]) => html`
    <input type="radio" name="route" id="r-${k}" value="${k}"${on(v.route === k)}><label for="r-${k}">${l}</label>`)}</div></div>
  <div class="grid2">
    <div class="field"><label for="mq">Сколько за раз</label><input id="mq" name="dose_qty" inputmode="decimal" value="${num(v.dose_qty)}" placeholder="1 или 0,5"></div>
    <div class="field"><label for="mu">Чего</label><input id="mu" name="dose_unit" list="units" value="${v.dose_unit}" placeholder="таблетка">
      <datalist id="units">${Object.keys(M.UNITS).map((u) => html`<option value="${u}">`)}</datalist></div>
  </div>
  <span class="hint">Мазь или крем — оставьте число пустым и напишите, как: «нанести на очаги».</span>
  <div class="field"><span class="lab">Когда</span><div class="pills big">${M.SLOTS.map((s) => html`
    <input type="checkbox" name="slots" id="s-${s}" value="${s}"${on(v.slots.includes(s))}><label for="s-${s}">${M.SLOT_NAMES[s]} · ${M.slotTime(state, s)}</label>`)}</div>
    <span class="hint">Ничего не отмечено — «по мере надобности»: без напоминаний.</span></div>
  <div class="field"><span class="lab">Еда</span><div class="pills big">${Object.entries(M.FOODS).map(([k, l]) => html`
    <input type="radio" name="food" id="f-${k}" value="${k}"${on(v.food === k)}><label for="f-${k}">${l}</label>`)}</div></div>
  <div class="field"><label for="fm">За сколько минут до еды (или через сколько после)</label><input id="fm" name="food_min" inputmode="numeric" value="${v.food_min ?? ''}" placeholder="до еды — обычно 30"></div>
  ${courses.length ? html`<div class="field"><label for="mc">Курс из «Анализов»</label>
    <select id="mc" name="course_id" data-course-sel><option value="" data-end="">Нет — свои даты</option>${courses.map((c) => html`
      <option value="${c.id}" data-end="${c.end_date || ''}"${v.course_id === c.id ? raw(' selected') : ''}>${c.name}${c.end_date ? ` — до ${short(c.end_date)}` : ''}</option>`)}</select>
    <span class="hint">С курсом последний день общий: поменяете здесь — сроки анализов пересчитаются.</span></div>` : ''}
  <div class="grid2">
    <div class="field"><label for="ms">Первый день</label><input id="ms" type="date" name="start_date" value="${v.start_date || ''}"></div>
    <div class="field"><label for="me">Последний день</label><input id="me" type="date" name="end_date" value="${end || ''}"></div>
  </div>
  <span class="hint">Последний день пустой — бессрочно.</span>
  <div class="field"><label for="mt">Про срок (необязательно)</label><input id="mt" name="end_note" value="${v.end_note}" placeholder="Например: курс 10–14 дней"></div>
  <div class="field"><label for="mk">Сколько есть сейчас, штук</label><input id="mk" name="stock" inputmode="decimal" value="${num(v.stock)}" placeholder="необязательно — подскажу, когда купить"></div>
  <div class="field"><label for="mo">Заметка</label><textarea id="mo" name="note">${v.note}</textarea></div>
</form>
${m ? html`<details class="more mt24">
  <summary class="btn ghost warnc">Удалить лекарство</summary>
  <form class="sheet" data-form="med-delete" data-id="${m.id}">
    <p class="lead">«${m.name}» пропадёт из графика. Уже добавленные события в Календаре удалите там.</p>
    <button class="btn danger" type="submit">Да, удалить</button>
  </form>
</details>` : ''}`;
  const cta = html`<div class="cta"><div class="in"><button class="btn" type="submit" form="mf">${m ? 'Сохранить' : 'Добавить'}</button></div></div>`;
  return page(m ? m.name : 'Новое лекарство', 'meds', body, { cta, wrap: ' has-cta' });
}

// ---------- маршруты ----------

/** «#/visit/3/prep?x=1» → экран. Возвращает {title, html} или {redirect}. */
export function render(hash, ctx) {
  const h = (hash || '').replace(/^#/, '') || '/';
  const [path, query = ''] = h.split('?');
  const params = new URLSearchParams(query);
  let m;
  if (path === '/' || path === '') return medsView(ctx);
  if (path === '/labs') return homeView(ctx);
  if (path === '/med/new') return medFormView(ctx, null);
  if ((m = /^\/med\/(\d+)$/.exec(path))) return medFormView(ctx, +m[1]);
  if (path === '/plan') return planView(ctx, params);
  if ((m = /^\/visit\/(\d+)$/.exec(path))) return visitView(ctx, +m[1]);
  if ((m = /^\/visit\/(\d+)\/prep$/.exec(path))) return prepView(ctx, +m[1]);
  if (path === '/doctors') return doctorsView(ctx);
  if (path === '/add') return addView(ctx);
  if (path === '/card') return cardView(ctx);
  if ((m = /^\/doc\/(\d+)$/.exec(path))) return docView(ctx, +m[1]);
  if (path === '/more') return moreView(ctx);
  return { redirect: '#/' };
}

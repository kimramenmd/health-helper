// Состояние приложения и действия над ним. Перенос labs/db.py (что хранится и как меняется)
// и проверок из app/main.py. Здесь нет браузера: сохранение в телефоне — в store.js.
import { fmt, isISO, parseISO, parseTime } from './dates.js';
import { DEFAULT_SLOTS, FOODS, PARTS, ROUTES, SLOTS, takeSlot, untakeSlot } from './meds.js';
import { PREPS, getPrep } from './prep.js';
import { checkCondition, evaluate, recalc, toInt } from './rules.js';

export const SCHEMA = 2; // версия формата данных в телефоне (2 — раздел «Таблетки»)

export const MATERIALS = ['кровь', 'кал', 'моча', 'мазок', 'инструментальное'];
export const TEST_STATUSES = ['planned', 'scheduled', 'done', 'cancelled'];
export const KINDS = ['lab', 'imaging', 'consult', 'procedure']; // анализ / обследование / консультация / процедура
export const SOURCES = ['doctor', 'guideline', 'self']; // назначил врач / общая рекомендация / решил сам
export const FLAGS = ['', 'low', 'high', 'critical', 'abnormal'];
export const VISIT_STATUSES = ['planned', 'done'];
export const DOC_KINDS = {
  lab_result: 'Анализы',
  imaging: 'МРТ / УЗИ / КТ',
  prescription: 'Назначение врача',
  discharge: 'Выписка, заключение',
  other: 'Другое',
};
export const MAX_UPLOAD = 40 * 1024 * 1024;
export const PREP_ITEM = /^[a-z_]+-[a-z]+\d+$/;

export function emptyState() {
  return {
    schema: SCHEMA,
    courses: [],
    tests: [],
    visits: [],
    results: [],
    steps: [],
    documents: [],
    prep: {}, // копия наборов подготовки на момент загрузки (как таблица prep_instructions)
    salt: '', // случайная метка установки — для UID событий календаря
    meds: [], // лекарства (раздел «Таблетки»)
    med_slots: { ...DEFAULT_SLOTS }, // время приёмов
    med_log: {}, // отметки «выпил»: «ГГГГ-ММ-ДД|слот|часть» → {taken_at, ids, used}
    seed_updated: '', // когда сделан файл с сайта (data.enc.json), из которого данные; '' — не с сайта
  };
}

const SEED_UPDATED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?$/;

/** Метка «когда сделан файл с сайта»: только время в формате ISO, иначе ''. */
export function cleanSeedUpdated(x) {
  return typeof x === 'string' && SEED_UPDATED.test(x) ? x : '';
}

export function isEmpty(state) {
  return !state.tests.length && !state.courses.length && !state.steps.length;
}

// ---------- проверка входных данных (формат seed.from_dict + ограничения таблиц) ----------

const fail = (msg) => { throw new Error(msg); };
const obj = (x, what) => (x && typeof x === 'object' && !Array.isArray(x) ? x : fail(`${what}: ожидался объект`));
const list = (x, what) => (x === undefined || x === null ? [] : Array.isArray(x) ? x : fail(`${what}: ожидался список`));
const id = (x, what) => (Number.isInteger(x) && x > 0 ? x : fail(`${what}: нет числового id`));
const str = (x, def = '') => (x === undefined || x === null ? def : String(x));
const optDate = (x, what) => {
  if (x === undefined || x === null || x === '') return null;
  try { return parseISO(x); } catch { return fail(`${what}: неверная дата «${x}»`); }
};
const optInt = (x, what) => {
  if (x === undefined || x === null || x === '') return null;
  return Number.isInteger(x) ? x : fail(`${what}: «${x}» — не целое число`);
};
const optNum = (x, what) => {
  if (x === undefined || x === null || x === '') return null;
  return typeof x === 'number' && Number.isFinite(x) ? x : fail(`${what}: «${x}» — не число`);
};
const oneOf = (x, allowed, def, what) => {
  const v = x === undefined || x === null ? def : x;
  return allowed.includes(v) ? v : fail(`${what}: недопустимое значение «${v}»`);
};

function cleanRule(r, what) {
  const rule = obj(r ?? { type: 'on_demand' }, `${what}, timing_rule`);
  const out = {};
  for (const [k, v] of Object.entries(rule)) {
    if (['type', 'course_id', 'plus_days', 'date', 'anchor_date', 'months_min', 'months_max',
      'depends_on_code', 'condition'].includes(k)) out[k] = v;
  }
  if (!out.type) out.type = 'on_demand';
  return out;
}

/** Назначение с полями по умолчанию, как dataclass PrescribedTest. */
export function makeTest(t) {
  const what = `Анализ ${t && t.name ? `«${t.name}»` : ''}`.trim();
  obj(t, what);
  return {
    id: t.id === null || t.id === undefined ? null : id(t.id, what),
    code: t.code === undefined || t.code === null || t.code === '' ? null : String(t.code),
    name: str(t.name).trim() || fail(`${what}: нет названия`),
    material: oneOf(t.material, MATERIALS, undefined, `${what}, material`),
    prescribed_by: str(t.prescribed_by),
    prescribed_date: optDate(t.prescribed_date, `${what}, prescribed_date`),
    price: optInt(t.price, `${what}, price`),
    turnaround_days: optInt(t.turnaround_days, `${what}, turnaround_days`),
    status: oneOf(t.status, TEST_STATUSES, 'planned', `${what}, status`),
    timing_rule: cleanRule(t.timing_rule, what),
    earliest_date: optDate(t.earliest_date, `${what}, earliest_date`),
    prep_id: t.prep_id === undefined || t.prep_id === null ? null : String(t.prep_id),
    lab_constraint: str(t.lab_constraint),
    linked_visit_id: t.linked_visit_id === undefined || t.linked_visit_id === null ? null : id(t.linked_visit_id, what),
    note: str(t.note),
    kind: oneOf(t.kind, KINDS, 'lab', `${what}, kind`),
    source: oneOf(t.source, SOURCES, 'doctor', `${what}, source`),
  };
}

/** Лекарство с полями по умолчанию. Без приёмов (slots: []) — «по мере надобности». */
export function makeMed(m, { needId = true } = {}) {
  const what = `Лекарство ${m && m.name ? `«${m.name}»` : ''}`.trim();
  obj(m, what);
  const route = oneOf(m.route, Object.keys(ROUTES), 'inside', `${what}, route`);
  const dose = optNum(m.dose_qty, `${what}, dose_qty`);
  if (dose !== null && !(dose > 0)) fail(`${what}: доза должна быть больше нуля`);
  const unit = str(m.dose_unit).trim() || (dose === null ? '' : 'таблетка');
  if (dose === null && !unit) fail(`${what}: нет дозы`);
  const slots = list(m.slots, `${what}, slots`);
  for (const s of slots) if (!SLOTS.includes(s)) fail(`${what}: неизвестный приём «${s}»`);
  const foodMin = optInt(m.food_min, `${what}, food_min`);
  if (foodMin !== null && (foodMin < 0 || foodMin > 240)) fail(`${what}: минут до/после еды — от 0 до 240`);
  const start = optDate(m.start_date, `${what}, start_date`);
  const end = optDate(m.end_date, `${what}, end_date`);
  const stock = optNum(m.stock, `${what}, stock`);
  if (stock !== null && stock < 0) fail(`${what}: запас не может быть меньше нуля`);
  const courseId = m.course_id === undefined || m.course_id === null ? null : id(m.course_id, `${what}, course_id`);
  return {
    id: needId ? id(m.id, what) : null,
    name: str(m.name).trim() || fail('Лекарство без названия'),
    route,
    dose_qty: dose,
    dose_unit: unit,
    slots: SLOTS.filter((s) => slots.includes(s)),
    food: route === 'outside' ? 'any' : oneOf(m.food, Object.keys(FOODS), 'any', `${what}, food`),
    food_min: route === 'outside' ? null : foodMin,
    start_date: start,
    end_date: end,
    end_note: str(m.end_note).trim(),
    course_id: courseId,
    stock,
    note: str(m.note),
  };
}

/** Время приёмов: неверное — по умолчанию. */
export function cleanSlots(x) {
  const out = { ...DEFAULT_SLOTS };
  if (x && typeof x === 'object' && !Array.isArray(x)) {
    for (const s of SLOTS) {
      try { out[s] = parseTime(x[s]); } catch { /* остаётся по умолчанию */ }
    }
  }
  return out;
}

const LOG_KEY = /^(\d{4}-\d{2}-\d{2})\|([a-z]+)\|([a-z]+)$/;

/** Отметки «выпил»: битые записи пропускаем, остальное — как есть. */
export function cleanLog(x) {
  const out = {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) return out;
  for (const [k, v] of Object.entries(x)) {
    const m = LOG_KEY.exec(k);
    if (!m || !isISO(m[1]) || !SLOTS.includes(m[2]) || !PARTS.includes(m[3]) || !v || typeof v !== 'object') continue;
    const used = {};
    if (v.used && typeof v.used === 'object') {
      for (const [i, u] of Object.entries(v.used)) if (/^\d+$/.test(i) && typeof u === 'number' && u >= 0) used[i] = u;
    }
    out[k] = { taken_at: str(v.taken_at), ids: (Array.isArray(v.ids) ? v.ids : []).filter((i) => Number.isInteger(i)), used };
  }
  return out;
}

/** Лекарства курса берут его дату конца; курса нет — связь убираем, своя дата остаётся. */
export function relinkMeds(state) {
  for (const m of state.meds) {
    if (m.course_id === null) continue;
    const c = state.courses.find((x) => x.id === m.course_id);
    if (c) m.end_date = c.end_date || null;
    else m.course_id = null;
  }
}

/** Разбор JSON в формате seed.from_dict: {courses, tests, next_steps} + необязательно {meds, med_slots}.
 *  meds / med_slots / med_log — null, если в файле их нет (тогда текущие таблетки не трогаем). */
export function fromDict(d) {
  obj(d, 'Файл');
  if (!('tests' in d) && !('courses' in d) && !('next_steps' in d) && !('meds' in d)) {
    fail('В файле нет назначений (ожидались разделы courses, tests, next_steps, meds)');
  }
  const courses = list(d.courses, 'courses').map((c) => {
    obj(c, 'Курс');
    return { id: id(c.id, 'Курс'), name: str(c.name).trim() || fail('Курс без названия'),
      end_date: optDate(c.end_date, `Курс «${c.name}»`) };
  });
  const tests = list(d.tests, 'tests').map((t) => {
    const out = makeTest(t);
    if (out.id === null) fail(`Анализ «${out.name}»: нет числового id`);
    return out;
  });
  const steps = list(d.next_steps, 'next_steps').map((n) => {
    obj(n, 'Шаг');
    return { id: id(n.id, 'Шаг'), title: str(n.title).trim() || fail('Шаг без названия'), note: str(n.note),
      approx: str(n.approx), done: Boolean(n.done) };
  });
  const meds = 'meds' in d ? list(d.meds, 'meds').map((m) => makeMed(m)) : null;
  for (const [name, arr] of [['courses', courses], ['tests', tests], ['next_steps', steps], ['meds', meds || []]]) {
    if (new Set(arr.map((x) => x.id)).size !== arr.length) fail(`${name}: id повторяются`);
  }
  const courseIds = new Set(courses.map((c) => c.id));
  for (const m of meds || []) {
    if (m.course_id !== null && !courseIds.has(m.course_id)) fail(`Лекарство «${m.name}»: нет курса с id ${m.course_id}`);
  }
  return {
    courses, tests, steps, meds,
    med_slots: 'med_slots' in d ? cleanSlots(d.med_slots) : null,
    med_log: 'med_log' in d ? cleanLog(d.med_log) : null,
  };
}

/** Предзагрузка: наборы подготовки + данные из файла. Только в пустое состояние (как db.load_seed). */
export function loadSeed(state, data) {
  if (state.tests.length) return false;
  const { courses, tests, steps, meds, med_slots: slots, med_log: log } = fromDict(data);
  state.prep = Object.fromEntries([...PREPS].map(([k, p]) => [k, JSON.parse(JSON.stringify(p))]));
  state.courses = courses;
  state.tests = tests;
  state.steps = steps;
  if (meds) {
    state.meds = meds;
    state.med_log = log || {};
  }
  if (slots) state.med_slots = slots;
  relinkMeds(state);
  recalcAll(state);
  return true;
}

// ---------- чтение ----------

const byId = (a, b) => a.id - b.id;

export function coursesMap(state) {
  return new Map([...state.courses].sort(byId).map((c) => [c.id, c]));
}

/** Последний результат по каждому коду (для правил). */
export function resultsMap(state) {
  const out = new Map();
  const rs = [...state.results].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
  for (const r of rs) out.set(r.code, r);
  return out;
}

export function resultHistory(state, code) {
  return [...state.results].filter((r) => r.code === code)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
}

export function tests(state) {
  return [...state.tests].sort(byId);
}

export function visits(state) {
  return [...state.visits].sort((a, b) =>
    (a.planned_date < b.planned_date ? -1 : a.planned_date > b.planned_date ? 1 : a.id - b.id));
}

export function visit(state, visitId) {
  return state.visits.find((v) => v.id === visitId) || null;
}

export function nextSteps(state) {
  return [...state.steps].sort(byId);
}

export function prep(state, prepId) {
  return getPrep(prepId);
}

export function documents(state) {
  const key = (d) => d.doc_date || d.created_at || '';
  return [...state.documents].sort((a, b) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : b.id - a.id));
}

export function document(state, docId) {
  return state.documents.find((d) => d.id === docId) || null;
}

const nextId = (arr) => arr.reduce((m, x) => Math.max(m, x.id || 0), 0) + 1; // как INTEGER PRIMARY KEY

// ---------- действия ----------

/** Пересчитать earliest_date и вернуть предупреждения о визитах раньше допустимой даты. */
export function recalcAll(state) {
  const ts = tests(state);
  recalc(ts, coursesMap(state), resultsMap(state));
  const warnings = [];
  const map = new Map(ts.map((t) => [t.id, t]));
  for (const v of visits(state)) {
    if (v.status !== 'planned') continue;
    for (const tid of v.tests) {
      const t = map.get(tid);
      if (t && t.earliest_date && t.earliest_date > v.planned_date) {
        warnings.push(`⚠️ ${t.name}: теперь можно сдавать только с ${fmt(t.earliest_date)}, `
          + `а визит стоит на ${fmt(v.planned_date)}. Перенести?`);
      }
    }
  }
  return warnings;
}

/** Изменили дату окончания курса → сроки пересчитываются сами (критерий 17). */
export function setCourseEnd(state, courseId, end) {
  const c = state.courses.find((x) => x.id === courseId);
  if (c) c.end_date = end ? parseISO(end) : null;
  relinkMeds(state); // у таблеток этого курса — та же дата
  return recalcAll(state);
}

export function addCourse(state, name, end) {
  const c = { id: nextId(state.courses), name, end_date: end ? parseISO(end) : null };
  state.courses.push(c);
  return c.id;
}

export function addTest(state, t) {
  const test = makeTest({ ...t, id: null });
  test.id = nextId(state.tests);
  state.tests.push(test);
  recalcAll(state);
  return test.id;
}

export function addResult(state, code, value, on, extra = {}) {
  const r = {
    id: nextId(state.results), code, value, date: parseISO(on), value_text: '', unit: '', ref_low: null,
    ref_high: null, ref_text: '', flag: '', document_id: null, ...extra,
  };
  if (!r.flag && r.value !== null && r.value !== undefined) {
    if (r.ref_high !== null && r.ref_high !== undefined && r.value > r.ref_high) r.flag = 'high';
    else if (r.ref_low !== null && r.ref_low !== undefined && r.value < r.ref_low) r.flag = 'low';
  }
  if (!FLAGS.includes(r.flag)) fail(`Недопустимая пометка результата «${r.flag}»`);
  state.results.push(r);
  return recalcAll(state);
}

export function createVisit(state, testIds, on, labName = '', branch = '', at = '08:00') {
  const ts = new Map(state.tests.map((t) => [t.id, t]));
  const chosen = testIds.map((i) => ts.get(i) || fail(`Нет анализа ${i}`));
  const v = {
    id: nextId(state.visits), planned_date: parseISO(on), planned_time: parseTime(at), lab_name: labName,
    branch, tests: [...testIds], status: 'planned', total_price: chosen.reduce((s, t) => s + (t.price || 0), 0),
    reminder_sent: {}, done_date: null, prep_done: {},
  };
  state.visits.push(v);
  for (const t of chosen) {
    t.status = 'scheduled';
    t.linked_visit_id = v.id;
  }
  return v;
}

export function moveVisit(state, visitId, day, at, labName, branch) {
  const v = visit(state, visitId);
  if (!v || v.status !== 'planned') fail('Визит нельзя изменить');
  v.planned_date = parseISO(day);
  v.planned_time = parseTime(at);
  v.lab_name = labName;
  v.branch = branch;
  return v;
}

export function cancelVisit(state, visitId) {
  for (const t of state.tests) {
    if (t.linked_visit_id === visitId) {
      t.status = 'planned';
      t.linked_visit_id = null;
    }
  }
  state.visits = state.visits.filter((v) => v.id !== visitId);
}

export function markVisitDone(state, visitId, on) {
  const v = visit(state, visitId);
  if (!v) return;
  v.status = 'done';
  v.done_date = parseISO(on);
  for (const t of state.tests) if (t.linked_visit_id === visitId) t.status = 'done';
}

export function markReminderSent(state, visitId, kind) {
  const v = visit(state, visitId);
  if (v) v.reminder_sent = { ...v.reminder_sent, [kind]: true };
}

export function togglePrep(state, visitId, item) {
  if (!PREP_ITEM.test(item)) fail('Неверная отметка подготовки');
  const v = visit(state, visitId) || fail('Визит не найден');
  v.prep_done = { ...v.prep_done, [item]: !v.prep_done[item] };
  return v.prep_done;
}

export function toggleStep(state, stepId) {
  const s = state.steps.find((x) => x.id === stepId);
  if (s) s.done = !s.done;
}

/** «Врач назначил» / «Не нужно — убрать»: только между planned и cancelled. */
export function setTestStatus(state, testId, status) {
  if (status !== 'planned' && status !== 'cancelled') fail('Недопустимый статус');
  const t = state.tests.find((x) => x.id === testId);
  if (t && (t.status === 'planned' || t.status === 'cancelled')) t.status = status;
}

export function setTestDate(state, testId, day) {
  const t = state.tests.find((x) => x.id === testId);
  if (t && t.status === 'planned') t.timing_rule = { type: 'fixed_date', date: parseISO(day) };
  return recalcAll(state);
}

export function addDocument(state, d) {
  const doc = {
    id: nextId(state.documents),
    kind: Object.hasOwn(DOC_KINDS, d.kind) ? d.kind : 'other',
    title: d.title,
    doc_date: d.doc_date ? parseISO(d.doc_date) : null,
    file_name: d.file_name || '',
    sha256: d.sha256 || '',
    mime: d.mime || '',
    size: d.size || 0,
    source: d.source || 'upload',
    status: 'new',
    note: d.note || '',
    created_at: d.created_at,
  };
  state.documents.push(doc);
  return doc.id;
}

// ---------- таблетки ----------

export function med(state, medId) {
  return state.meds.find((m) => m.id === medId) || null;
}

/** Добавить (medId = null) или изменить лекарство. Связано с курсом и дата конца другая —
 *  меняем курс через setCourseEnd: сроки анализов пересчитываются, как на экране «Анализы».
 *  Возвращает сообщения для экрана. */
export function saveMed(state, medId, m) {
  const out = [];
  if (m.course_id !== null) {
    const c = state.courses.find((x) => x.id === m.course_id) || fail('Курс не найден');
    if ((c.end_date || null) !== (m.end_date || null)) {
      out.push(...setCourseEnd(state, c.id, m.end_date));
      out.push(`Конец курса «${c.name}» теперь ${m.end_date ? fmt(m.end_date) : 'не указан'} — сроки анализов пересчитаны.`);
    }
  }
  if (medId === null) {
    state.meds.push(makeMed({ ...m, id: nextId(state.meds) }));
  } else {
    const cur = med(state, medId) || fail('Лекарство не найдено');
    Object.assign(cur, makeMed({ ...m, id: cur.id }));
  }
  relinkMeds(state);
  return out;
}

export function deleteMed(state, medId) {
  state.meds = state.meds.filter((m) => m.id !== medId);
}

const slotTimeOf = (state, s) => (state.med_slots && state.med_slots[s]) || DEFAULT_SLOTS[s];

/** Время приёмов: по порядку утро → день → ближе к вечеру → вечер → на ночь, в пределах одних суток. */
export function setMedSlots(state, times) {
  const out = {};
  for (const s of SLOTS) {
    // приёма нет в форме (старая версия экрана) — прежнее время; пустое поле — ошибка
    const t = times[s] === undefined ? slotTimeOf(state, s) : times[s];
    try { out[s] = parseTime(t); } catch { fail('Укажите время каждого приёма'); }
  }
  for (let i = 1; i < SLOTS.length; i++) {
    if (out[SLOTS[i]] <= out[SLOTS[i - 1]]) fail('Время должно идти по порядку: утро → день → ближе к вечеру → вечер → на ночь');
  }
  state.med_slots = out;
}

export function takeMeds(state, day, slot, part, takenAt) {
  return takeSlot(state, parseISO(day), slot, part, takenAt);
}

export function untakeMeds(state, day, slot, part) {
  untakeSlot(state, parseISO(day), slot, part);
}

/** Лекарство из формы. Бросает понятную ошибку — её показываем над полями. */
export function medFromForm(f, state, today) {
  const num = (k, what) => {
    const v = field(f, k).trim().replace(',', '.');
    if (!v) return null;
    if (!/^\d+(\.\d+)?$/.test(v)) fail(`${what}: нужно число, например 1 или 0,5`);
    return Number(v);
  };
  const name = field(f, 'name').trim();
  if (!name) fail('Укажите название лекарства');
  const route = field(f, 'route', 'inside');
  if (!Object.hasOwn(ROUTES, route)) fail('Неверные данные формы');
  const dose = num('dose_qty', 'Доза');
  if (dose !== null && !(dose > 0)) fail('Доза должна быть больше нуля');
  const unit = field(f, 'dose_unit').trim();
  if (dose === null && !unit) fail('Укажите дозу: например «1 таблетка» или «нанести на очаги»');
  const slots = (typeof f.getAll === 'function' ? f.getAll('slots') : [].concat(f.slots || [])).map(String);
  const food = field(f, 'food', 'any');
  if (!Object.hasOwn(FOODS, food)) fail('Неверные данные формы');
  const fm = field(f, 'food_min').trim();
  if (fm && !/^\d+$/.test(fm)) fail('Минуты до/после еды — целое число');
  const cid = field(f, 'course_id');
  if (cid && !state.courses.some((c) => String(c.id) === cid)) fail('Курс не найден');
  const date = (k, what) => {
    const v = field(f, k);
    if (!v) return null;
    try { return parseISO(v); } catch { return fail(`${what}: неверная дата`); }
  };
  const start = date('start_date', 'Первый день');
  const end = date('end_date', 'Последний день');
  if (start && end && end < start) fail('Последний день раньше первого');
  if (end && !start && end < today) fail('Последний день уже прошёл');
  return makeMed({
    name, route, dose_qty: dose, dose_unit: unit, slots, food, food_min: fm ? Number(fm) : null,
    start_date: start, end_date: end, end_note: field(f, 'end_note'), course_id: cid ? Number(cid) : null,
    stock: num('stock', 'Запас'), note: field(f, 'note').trim(),
  }, { needId: false });
}

// ---------- формы (проверки из app/main.py) ----------

const field = (f, k, def = '') => {
  const v = typeof f.get === 'function' ? f.get(k) : f[k];
  return v === undefined || v === null ? def : String(v);
};

/** Новое назначение из формы. Бросает «Срок заполнен неверно: …», как POST /tests. */
export function testFromForm(f, courses, today) {
  const rule = field(f, 'rule', 'on_demand');
  const material = field(f, 'material', 'кровь');
  const name = field(f, 'name').trim();
  if (!name) fail('Укажите, что назначили');
  const builders = {
    after_course_end: () => ({ type: rule, course_id: toInt(field(f, 'course_id')),
      plus_days: toInt(field(f, 'plus_days', '3') || 0) }),
    fixed_date: () => ({ type: rule, date: parseISO(field(f, 'fixed')) }),
    interval_from: () => {
      const r = { type: rule, anchor_date: parseISO(field(f, 'anchor')),
        months_min: toInt(field(f, 'months_min', '3') || 0) };
      const max = field(f, 'months_max');
      if (max) r.months_max = toInt(max);
      return r;
    },
    after_result: () => ({ type: rule, depends_on_code: field(f, 'dep_code').trim(),
      condition: field(f, 'condition').trim() }),
    on_demand: () => ({ type: 'on_demand' }),
  };
  if (!Object.hasOwn(builders, rule) || !MATERIALS.includes(material)) fail('Неверные данные формы');
  let timing;
  try {
    timing = builders[rule]();
    evaluate(timing, courses, new Map()); // проверка курса
    if (rule === 'after_result') {
      if (!timing.depends_on_code) fail('нет кода прошлого анализа');
      checkCondition(timing.condition, { code: timing.depends_on_code, value: 0.0, date: today, value_text: '', flag: '' });
    }
  } catch (e) {
    throw new Error(`Срок заполнен неверно: ${e.message}`);
  }
  const price = field(f, 'price').trim();
  const turnaround = field(f, 'turnaround').trim();
  const pd = field(f, 'prescribed_date');
  const prepId = field(f, 'prep_id');
  const kind = field(f, 'kind', 'lab');
  const source = field(f, 'source', 'doctor');
  return {
    code: field(f, 'code').trim() || null,
    name,
    material,
    prescribed_by: field(f, 'prescribed_by').trim(),
    prescribed_date: pd ? parseISO(pd) : today,
    price: /^\d+$/.test(price) ? parseInt(price, 10) : null,
    turnaround_days: /^\d+$/.test(turnaround) ? parseInt(turnaround, 10) : null,
    timing_rule: timing,
    prep_id: getPrep(prepId) ? prepId : null,
    lab_constraint: field(f, 'constraint').trim(),
    note: field(f, 'note').trim(),
    kind: KINDS.includes(kind) ? kind : 'lab',
    source: SOURCES.includes(source) ? source : 'doctor',
  };
}

/** Состояние из копии: проверка формата и версии схемы. */
export function normalizeState(s) {
  obj(s, 'Копия');
  const schema = s.schema ?? 0;
  if (!Number.isInteger(schema) || schema < 1) fail('Это не копия приложения');
  if (schema > SCHEMA) fail('Копия сделана более новой версией приложения — обновите страницу');
  // Миграции по шагам. schema 1 → 2: появились meds, med_slots, med_log (у старых данных — пусто и по умолчанию).
  const out = emptyState();
  const base = fromDict({ courses: s.courses || [], tests: s.tests || [], next_steps: s.steps || [] });
  out.courses = base.courses;
  out.tests = base.tests;
  out.steps = base.steps;
  out.visits = list(s.visits, 'visits').map((v) => {
    obj(v, 'Визит');
    return {
      id: id(v.id, 'Визит'), planned_date: parseISO(v.planned_date), planned_time: parseTime(v.planned_time || '08:00'),
      lab_name: str(v.lab_name), branch: str(v.branch),
      tests: list(v.tests, 'Визит, tests').map((x) => id(x, 'Визит, анализ')),
      status: oneOf(v.status, VISIT_STATUSES, 'planned', 'Визит, status'),
      total_price: Number.isInteger(v.total_price) ? v.total_price : 0,
      reminder_sent: boolMap(v.reminder_sent), done_date: optDate(v.done_date, 'Визит, done_date'),
      prep_done: boolMap(v.prep_done),
    };
  });
  out.results = list(s.results, 'results').map((r) => {
    obj(r, 'Результат');
    return {
      id: id(r.id, 'Результат'), code: str(r.code) || fail('Результат без кода'), value: optNum(r.value, 'Результат'),
      date: parseISO(r.date), value_text: str(r.value_text), unit: str(r.unit),
      ref_low: optNum(r.ref_low, 'Результат'), ref_high: optNum(r.ref_high, 'Результат'), ref_text: str(r.ref_text),
      flag: oneOf(r.flag, FLAGS, '', 'Результат, flag'), document_id: r.document_id ?? null,
    };
  });
  out.documents = list(s.documents, 'documents').map((d) => {
    obj(d, 'Документ');
    return {
      id: id(d.id, 'Документ'), kind: Object.hasOwn(DOC_KINDS, d.kind) ? d.kind : 'other',
      title: str(d.title) || 'Документ', doc_date: optDate(d.doc_date, 'Документ'), file_name: str(d.file_name),
      sha256: str(d.sha256), mime: str(d.mime), size: Number.isInteger(d.size) ? d.size : 0,
      source: str(d.source, 'upload'), status: str(d.status, 'new'), note: str(d.note),
      created_at: str(d.created_at),
    };
  });
  out.prep = s.prep && typeof s.prep === 'object' ? JSON.parse(JSON.stringify(s.prep)) : {};
  out.salt = /^[a-z0-9]{1,32}$/.test(s.salt || '') ? s.salt : '';
  // seed_updated — необязательное поле (синхронизация с сайтом), схему не меняет: нет — значит ''.
  out.seed_updated = cleanSeedUpdated(s.seed_updated);
  if (schema >= 2) {
    out.meds = list(s.meds, 'meds').map((m) => makeMed(m));
    if (new Set(out.meds.map((m) => m.id)).size !== out.meds.length) fail('meds: id повторяются');
    out.med_slots = cleanSlots(s.med_slots);
    out.med_log = cleanLog(s.med_log);
  }
  relinkMeds(out);
  recalcAll(out);
  return out;
}

function boolMap(m) {
  const out = {};
  if (m && typeof m === 'object' && !Array.isArray(m)) {
    for (const [k, v] of Object.entries(m)) if (k !== '__proto__') out[k] = Boolean(v);
  }
  return out;
}

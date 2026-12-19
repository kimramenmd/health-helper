// Одностраничное приложение: hash-роутер, действия на экранах, сохранение в телефоне.
// Экраны строит views.js (с экранированием), здесь — только поведение.
import * as db from './db.js';
import { addDays, todayLocal } from './dates.js';
import { icsDataUrl, medsIcs, visitIcs } from './ics.js';
import { SLOTS } from './meds.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { render } from './views.js';

const root = document.getElementById('app');
const seedInput = document.getElementById('seed-file');
const backupInput = document.getElementById('backup-file');

let { state, error, recovered } = store.load();
let flash = error ? [error] : recovered ? ['Данные восстановлены'] : [];
// Открыто не с иконки (ссылка в чате, Safari, частный режим) — iPhone может стирать данные при закрытии.
// Предупреждаем на каждом экране, пока не откроют с иконки на экране «Домой».
const NOT_INSTALLED = 'Открыто не с иконки — здесь вход и отметки «выпил» могут стираться. В Safari нажмите «Поделиться» → «На экран «Домой»» и открывайте приложение только с иконки.';
// Вход по ссылке: …/#k=КОД — код запоминается сам, вводить не нужно.
{
  const m = /^#\/?k[=/]([a-z0-9-]{8,40})$/i.exec(window.location.hash);
  if (m) {
    try { localStorage.setItem('zdorovie-sync-code', m[1].toLowerCase().replace(/-/g, '')); } catch { /* спросим код формой */ }
    history.replaceState(null, '', window.location.pathname + '#/');
  }
}
let urls = []; // временные ссылки на файлы текущего экрана

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pad = (n) => String(n).padStart(2, '0');
const nowLocal = (d = new Date()) => `${todayLocal(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const nowSeconds = (d = new Date()) => `${nowLocal(d)}:${pad(d.getSeconds())}`;
const swReady = () => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller);
const here = (path) => new URL(path, window.location.href).href;

// ---------- экран ----------

function show() {
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  const d = new Date();
  const warn = isIOS && !standalone ? [NOT_INSTALLED] : [];
  const ctx = { state, today: todayLocal(d), now: nowLocal(d), flash: [...warn, ...flash], sync: Boolean(syncCode()) };
  flash = [];
  shownDay = ctx.today;
  shownAt = d.getTime();
  let out;
  try {
    out = render(window.location.hash, ctx);
  } catch (e) {
    out = render('#/more', { ...ctx, flash: [`Экран не открылся: ${e.message}`] });
  }
  if (out.redirect) {
    window.location.replace(out.redirect);
    return;
  }
  document.title = out.title;
  root.innerHTML = out.html; // собрано в views.js, всё из данных экранировано
  afterRender();
}

function go(hash) {
  if (window.location.hash === hash) show();
  else window.location.hash = hash;
}

function afterRender() {
  if (document.getElementById('f')) showRule();
  setupIcs().catch(() => {});
  setupDoc().catch(() => {});
}

window.addEventListener('hashchange', () => { show(); window.scrollTo(0, 0); });
// Вернулись в приложение на следующий день — пересчитать «сегодня». В тот же день не трогаем экран,
// чтобы не сбросить заполненную форму (например, после выбора фото). Исключение — экран «Таблетки»:
// «Сейчас / Следующий приём» зависит от часов, его обновляем, если прошло больше 5 минут.
let shownDay = todayLocal();
let shownAt = Date.now();
const onMeds = () => ['', '#', '#/'].includes(window.location.hash);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (todayLocal() !== shownDay || (onMeds() && Date.now() - shownAt > 5 * 60000)) {
    shownDay = todayLocal();
    show();
  }
  if (Date.now() - syncedAt > SYNC_EVERY) syncNow();
});

// ---------- действия ----------

/** Изменить состояние и сохранить. При ошибке — откат и сообщение. fn возвращает адрес перехода или null. */
function mutate(fn) {
  const snapshot = JSON.stringify(state);
  let next = null;
  try {
    next = fn();
    store.save(state);
  } catch (e) {
    state = JSON.parse(snapshot);
    flash = [e.message];
    next = null;
  }
  if (next) go(next);
  else show();
}

const text = (fd, k) => String(fd.get(k) ?? '').trim();

function testsOf(v) {
  const byId = new Map(state.tests.map((t) => [t.id, t]));
  return v.tests.filter((i) => byId.has(i)).map((i) => byId.get(i));
}

function handleForm(f) {
  const kind = f.dataset.form;
  const id = Number(f.dataset.id);
  const fd = new FormData(f);
  if (kind === 'doc-upload') { upload(f, fd); return; }
  if (kind === 'add-test') { addTest(fd); return; }
  if (kind === 'med-save') { saveMed(f, fd); return; }
  if (kind === 'sync-code') { syncSubmit(f, fd); return; }
  mutate(() => {
    switch (kind) {
      case 'med-take': {
        const day = String(fd.get('date') || '');
        const today = todayLocal();
        if (day !== today && day !== addDays(today, -1)) throw new Error('Отметить можно только сегодняшний приём');
        db.takeMeds(state, day, String(fd.get('slot') || ''), String(fd.get('part') || ''), nowSeconds());
        if (navigator.vibrate) navigator.vibrate(10);
        return null;
      }
      case 'med-untake':
        db.untakeMeds(state, String(fd.get('date') || ''), String(fd.get('slot') || ''), String(fd.get('part') || ''));
        return null;
      case 'med-delete':
        db.deleteMed(state, id);
        return '#/';
      case 'med-slots':
        db.setMedSlots(state, Object.fromEntries(SLOTS.map((s) => [s, String(fd.get(s) || '')])));
        flash = ['Время приёмов сохранено. Добавьте напоминания в Календарь ещё раз.'];
        return null;
      case 'plan': {
        const byId = new Map(state.tests.map((t) => [t.id, t]));
        const ids = String(fd.get('ids') || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s))
          .map(Number).filter((i) => byId.has(i) && byId.get(i).status === 'planned');
        if (!ids.length) return '#/labs';
        const day = String(fd.get('day') || '');
        if (!day) throw new Error('Выберите день визита');
        const v = db.createVisit(state, ids, day, text(fd, 'lab'), text(fd, 'branch'), String(fd.get('at') || '08:00'));
        return `#/visit/${v.id}`;
      }
      case 'visit-move':
        db.moveVisit(state, id, String(fd.get('day') || ''), String(fd.get('at') || '08:00'), text(fd, 'lab'), text(fd, 'branch'));
        return null;
      case 'visit-cancel':
        db.cancelVisit(state, id);
        return '#/labs';
      case 'visit-done': {
        const v = db.visit(state, id);
        if (!v || v.status !== 'planned') throw new Error('Визит уже отмечен');
        db.markVisitDone(state, id, todayLocal());
        return null;
      }
      case 'course-end':
        flash = db.setCourseEnd(state, id, String(fd.get('end') || '') || null);
        return '#/labs';
      case 'step':
        db.toggleStep(state, id);
        return null;
      case 'test-status':
        db.setTestStatus(state, id, String(fd.get('status') || ''));
        return null;
      case 'test-date':
        flash = db.setTestDate(state, id, String(fd.get('day') || ''));
        return '#/labs';
      case 'add-course': {
        const name = text(fd, 'name');
        if (!name) throw new Error('Укажите препарат');
        db.addCourse(state, name, String(fd.get('end') || '') || null);
        return null;
      }
      default:
        throw new Error('Неизвестное действие');
    }
  });
}

/** Новое назначение: при ошибке форма не сбрасывается, сообщение — над полями. */
function addTest(fd) {
  const err = document.getElementById('err');
  let t;
  try {
    t = db.testFromForm(fd, db.coursesMap(state), todayLocal());
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    window.scrollTo(0, 0);
    return;
  }
  mutate(() => { db.addTest(state, t); return '#/labs'; });
}

/** Лекарство: ошибка — над полями, форма не сбрасывается. */
function saveMed(f, fd) {
  const err = document.getElementById('err');
  let m;
  try {
    m = db.medFromForm(fd, state, todayLocal());
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
    window.scrollTo(0, 0);
    return;
  }
  const medId = f.dataset.id ? Number(f.dataset.id) : null;
  mutate(() => { flash = db.saveMed(state, medId, m); return '#/'; });
}

function showRule() {
  const checked = root.querySelector('input[name=rule]:checked');
  const v = checked ? checked.value : '';
  root.querySelectorAll('.rule').forEach((b) => { b.hidden = b.dataset.r !== v; });
}

root.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  handleForm(f);
});

root.addEventListener('change', (e) => {
  const t = e.target;
  if (t.matches('[data-autosubmit]') && t.form) handleForm(t.form);
  else if (t.matches('[data-other-day]') && t.value) {
    root.querySelectorAll('input[name=day]').forEach((r) => { r.checked = false; });
    const dx = document.getElementById('dx');
    dx.value = t.value;
    dx.checked = true;
  } else if (t.name === 'rule') showRule();
  else if (t.matches('[data-course-sel]')) {
    // выбрали курс — последний день берём из курса (одна дата на двоих)
    const opt = t.selectedOptions[0];
    const end = document.getElementById('me');
    if (opt && opt.value && end) end.value = opt.dataset.end || '';
  }
});

root.addEventListener('click', (e) => {
  const prep = e.target.closest('.check[data-prep]');
  if (prep) { togglePrep(prep); return; }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  if (act.dataset.act === 'pick-seed') seedInput.click();
  else if (act.dataset.act === 'paste-seed') pasteSeed();
  else if (act.dataset.act === 'pick-backup') backupInput.click();
  else if (act.dataset.act === 'backup') prepareBackup(act);
  else if (act.dataset.act === 'sync-now') syncNow({ manual: true });
  else if (act.dataset.act === 'sync-forget') { forgetCode(); show(); }
});

function togglePrep(b) {
  const on = !b.classList.contains('on');
  try {
    db.togglePrep(state, Number(b.dataset.visit), b.dataset.prep);
    store.save(state);
  } catch (e) {
    flash = [e.message];
    show();
    return;
  }
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  const c = document.getElementById('cnt');
  if (c) c.textContent = String(Number(c.textContent) + (on ? 1 : -1));
  if (navigator.vibrate) navigator.vibrate(10);
}

// ---------- документы ----------

async function upload(f, fd) {
  const file = fd.get('file');
  if (!(file instanceof File) || !file.size || file.size > db.MAX_UPLOAD) {
    flash = ['Файл пустой или больше 40 МБ'];
    show();
    return;
  }
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  btn.textContent = 'Сохраняю…';
  const snapshot = JSON.stringify(state);
  try {
    const buf = await file.arrayBuffer();
    const sha = await store.sha256(buf);
    if (state.documents.some((d) => d.sha256 === sha)) {
      flash = ['Этот файл уже есть в карте.'];
    } else {
      const docId = db.addDocument(state, {
        kind: String(fd.get('kind') || 'other'), title: text(fd, 'title') || file.name || 'Документ',
        doc_date: String(fd.get('doc_date') || '') || todayLocal(), file_name: file.name || '', sha256: sha,
        mime: file.type || '', size: file.size, note: text(fd, 'note'), created_at: nowSeconds(),
      });
      await store.putFile(docId, file.type || '', buf);
      store.save(state);
    }
  } catch (e) {
    state = JSON.parse(snapshot);
    flash = [`Не получилось сохранить файл: ${e.message}`];
  }
  show();
}

const SAFE_IMAGE = /^image\/(png|jpe?g|gif|webp|heic|heif|avif|bmp)$/i;

async function setupDoc() {
  const box = document.getElementById('docview');
  if (!box) return;
  const d = db.document(state, Number(box.dataset.doc));
  const blob = d ? await store.fileBlob(d.id).catch(() => null) : null;
  if (!blob) {
    box.querySelector('.empty').textContent = 'Файла нет в этом телефоне. Восстановите из копии или добавьте заново.';
    return;
  }
  const url = URL.createObjectURL(blob);
  urls.push(url);
  const type = d.mime || blob.type;
  if (SAFE_IMAGE.test(type)) {
    const img = document.createElement('img');
    img.className = 'docimg';
    img.alt = d.title;
    img.src = url;
    box.replaceChildren(img);
  } else if (type === 'application/pdf') {
    const fr = document.createElement('iframe');
    fr.className = 'docframe';
    fr.title = d.title;
    // Через service worker PDF открывается как обычная страница сайта; без него — по blob-ссылке.
    fr.src = swReady() ? here(`doc/${d.id}`) : url;
    box.replaceChildren(fr);
  } else {
    box.querySelector('.empty').textContent = 'Этот файл здесь не показать — отправьте его в нужное приложение кнопкой ниже.';
  }
  const share = document.getElementById('doc-share');
  const file = new File([blob], d.file_name || 'document', { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    share.hidden = false;
    share.onclick = () => navigator.share({ files: [file], title: d.title }).catch(() => {});
  }
  if (!standalone) {
    const open = document.getElementById('doc-open');
    open.href = url;
    open.hidden = false;
  }
}

// ---------- календарь (.ics) ----------

/** Кладём .ics в кэш, service worker отдаёт его по обычному адресу сайта с типом text/calendar —
 *  так iPhone (и в Safari, и с экрана «Домой») показывает окно «Добавить всё». */
async function icsUrl(name, ics, file) {
  if (!('caches' in window) || !swReady()) return null;
  const url = here(`ics/${name}.ics`);
  const c = await caches.open('zdorovie-ics');
  await c.put(url, new Response(ics, {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `inline; filename="${file}"` },
  }));
  return url;
}

async function setupIcs() {
  const a = document.getElementById('ics');
  if (!a) return;
  let name;
  let file;
  let built;
  if (a.dataset.ics === 'meds') {
    built = medsIcs(state, { now: nowLocal(), salt: state.salt });
    name = 'meds';
    file = 'tabletki.ics';
  } else {
    const v = db.visit(state, Number(a.dataset.ics));
    if (!v) return;
    built = visitIcs(v, testsOf(v), { now: nowLocal(), salt: state.salt });
    name = `visit-${v.id}`;
    file = 'visit.ics';
  }
  const { events, text: ics } = built;
  if (!events.length) { a.hidden = true; return; }
  const alt = document.getElementById('ics-alt');
  const blobUrl = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  urls.push(blobUrl);
  if (isIOS) {
    const sw = await icsUrl(name, ics, file).catch(() => null);
    if (sw) {
      a.href = sw;
      alt.href = icsDataUrl(ics);
      alt.textContent = 'Не открылось? Открыть другим способом';
    } else {
      a.href = icsDataUrl(ics);
      alt.href = blobUrl;
      alt.download = file;
    }
  } else {
    a.href = blobUrl;
    a.download = file;
    alt.href = icsDataUrl(ics);
    alt.textContent = 'Не скачалось? Открыть как календарь';
  }
  alt.hidden = false;
}

// ---------- мои данные: загрузка, копия, восстановление ----------

async function readJson(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return null;
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error('это не JSON-файл');
  }
}

function persist() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

async function restoreFrom(obj) {
  const parsed = store.parseBackup(obj);
  const when = parsed.savedAt ? ` от ${new Date(parsed.savedAt).toLocaleString('ru-RU')}` : '';
  if (!window.confirm(`Восстановить всё из копии${when}? Текущие данные в телефоне заменятся.`)) return;
  state = await store.restoreBackup(parsed);
  persist();
  flash = ['Восстановлено из копии.'];
  go('#/');
}

async function importObj(obj) {
    if (store.isBackup(obj)) { await restoreFrom(obj); return; }
    db.fromDict(obj); // сначала проверить файл, потом спрашивать про замену
    const withMeds = 'meds' in obj;
    const ask = `Заменить назначения, курсы и визиты данными из файла? Документы в «Карте» останутся. ${withMeds ? 'Список таблеток тоже заменится.' : 'Таблетки останутся.'}`;
    if ((!db.isEmpty(state) || (withMeds && state.meds.length)) && !window.confirm(ask)) return;
    const next = store.importSeed(state, obj);
    store.save(next);
    state = next;
    persist();
    flash = ['Данные загружены.'];
    go(withMeds ? '#/' : '#/labs');
}

seedInput.addEventListener('change', async () => {
  try {
    const obj = await readJson(seedInput);
    if (obj) await importObj(obj);
  } catch (e) {
    flash = [`Файл не подошёл: ${e.message}`];
    show();
  }
});

/** С Mac через общий буфер обмена (Handoff): скопировали на Mac → здесь «Вставить мои данные». */
async function pasteSeed() {
  try {
    if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error('телефон не даёт читать буфер');
    const text = (await navigator.clipboard.readText()).trim();
    if (!text.startsWith('{')) throw new Error('в буфере не данные — скопируйте их на Mac ещё раз');
    await importObj(JSON.parse(text));
  } catch (e) {
    flash = [`Не вставилось: ${e.message}`];
    show();
  }
}

backupInput.addEventListener('change', async () => {
  try {
    const obj = await readJson(backupInput);
    if (obj) await restoreFrom(obj);
  } catch (e) {
    flash = [`Копия не подошла: ${e.message}`];
    show();
  }
});

/** Копия готовится асинхронно (файлы из IndexedDB), поэтому скачивание — отдельным нажатием. */
async function prepareBackup(btn) {
  btn.disabled = true;
  try {
    const json = await store.makeBackup(state);
    const name = `zdorovie-kopiya-${todayLocal()}.json`;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const link = document.getElementById('backup-link');
    link.href = url;
    link.download = name;
    document.getElementById('backup-ready').hidden = false;
    const share = document.getElementById('backup-share');
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      share.hidden = false;
      share.onclick = () => navigator.share({ files: [file] }).catch(() => {});
    }
  } catch (e) {
    flash = [`Копия не сохранилась: ${e.message}`];
    show();
  } finally {
    btn.disabled = false;
  }
}

// ---------- синхронизация: зашифрованная копия на сайте (sync.js) ----------
// Код хранится в телефоне. Есть код — при запуске, при возврате в приложение (не чаще раза в 10 минут)
// и по кнопке «Обновить сейчас» забираем data.enc.json; файл новее загруженного — подставляем данные сами.

const SYNC_EVERY = 10 * 60000;
let syncedAt = 0;
let syncing = false;

function syncCode() {
  try { return localStorage.getItem(sync.CODE_KEY) || ''; } catch { return ''; }
}

function forgetCode() {
  try { localStorage.removeItem(sync.CODE_KEY); } catch { /* нечего забывать */ }
}

/** Файл с сайта, всегда свежий (мимо кэша). Нет интернета или файла — ошибка с quiet: true. */
async function fetchSync() {
  let r;
  try {
    r = await fetch(`${sync.SYNC_FILE}?t=${Date.now()}`, { cache: 'no-store' });
  } catch {
    throw Object.assign(new Error('Нет интернета — попробуйте ещё раз'), { quiet: true });
  }
  if (!r.ok) {
    throw Object.assign(new Error(r.status === 404 ? 'На сайте пока нет ваших данных' : `Сайт не ответил (${r.status})`), { quiet: true });
  }
  try {
    return await r.json();
  } catch {
    throw Object.assign(new Error('Файл на сайте не прочитался'), { quiet: true });
  }
}

/** Подставить данные с сайта: отметки «выпил», документы и метка установки остаются. */
function applySync(data, updated) {
  const next = store.applySync(state, data, updated);
  store.save(next);
  state = next;
  persist();
}

/** Проверить копию на сайте. manual — нажали «Обновить сейчас» (тогда говорим и «новых нет», и «нет связи»). */
async function syncNow({ manual = false } = {}) {
  const code = syncCode();
  if (!code || syncing) return;
  syncing = true;
  syncedAt = Date.now();
  let note = null;
  try {
    const file = await fetchSync();
    if (file && file.updated === state.seed_updated) {
      if (manual) note = 'Новых данных нет — всё уже обновлено.';
      return;
    }
    const data = await sync.decryptSeed(file, code);
    applySync(data, file.updated);
    note = 'Данные обновлены';
  } catch (e) {
    if (e.badCode) {
      forgetCode();
      note = 'Код не подошёл — введите его заново';
    } else if (!e.quiet || manual) {
      note = `Данные с сайта не загрузились: ${e.message}`;
    }
  } finally {
    syncing = false;
    if (note) {
      flash = [note];
      show();
    }
  }
}

/** Форма «Восстановить мои данные»: проверить код на файле с сайта, запомнить его и подставить данные. */
async function syncSubmit(f, fd) {
  const err = f.querySelector('.sync-err');
  const btn = f.querySelector('button[type=submit]');
  const fail = (msg) => {
    err.textContent = msg;
    err.hidden = false;
    btn.disabled = false;
    btn.textContent = 'Восстановить';
  };
  const code = sync.normCode(fd.get('password'));
  if (!code) { fail('Введите код'); return; }
  btn.disabled = true;
  btn.textContent = 'Проверяю…';
  let file;
  let data;
  try {
    file = await fetchSync();
    data = await sync.decryptSeed(file, code);
  } catch (e) {
    fail(e.badCode ? 'Код не подошёл. Проверьте буквы и цифры.' : e.message);
    return;
  }
  try {
    applySync(data, file.updated);
  } catch (e) {
    fail(`Данные с сайта не подошли: ${e.message}`);
    return;
  }
  try { localStorage.setItem(sync.CODE_KEY, code); } catch { /* данные уже подставлены, код спросим снова */ }
  syncedAt = Date.now();
  flash = ['Готово. Код сохранён — если данные пропадут, они вернутся сами'];
  go('#/');
}

// ---------- запуск ----------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
persist(); // попросить Safari не стирать данные приложения
show();
syncNow();

// Офлайн без сервера: всё статическое — в кэше. Есть интернет — сначала берём свежий файл с сайта
// (и обновляем кэш), нет — отдаём из кэша. Так новая версия приложения видна сразу. VERSION всё равно
// поднимайте при правках — тогда телефон заново скачает все файлы и удалит старый кэш.
// Плюс два «виртуальных» адреса: ics/visit-N.ics и ics/meds.ics (файлы календаря из кэша, их кладёт app.js)
// и doc/N (документ «Карты» из IndexedDB) — чтобы iPhone открывал их как обычные файлы сайта.
// data.enc.json (зашифрованные данные) не кэшируем никогда: app.js сам берёт его с сайта.
const VERSION = 'v7';
const CACHE = `zdorovie-static-${VERSION}`;
const ICS_CACHE = 'zdorovie-ics';
const ASSETS = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './app.js', './views.js', './html.js', './db.js', './store.js', './dates.js', './rules.js', './prep.js',
  './grouping.js', './texts.js', './reminders.js', './ics.js', './meds.js', './sync.js',
  './icon-180.png', './icon-192.png', './icon-512.png',
];
const SCOPE = new URL('./', self.location).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('zdorovie-static-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function idbGet(id) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('zdorovie-files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const q = r.result.transaction('files').objectStore('files').get(id);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    };
  });
}

const INLINE = /^(application\/pdf|image\/(png|jpe?g|gif|webp|heic|heif|avif|bmp))$/i;

async function docResponse(id) {
  const f = await idbGet(id);
  if (!f) return new Response('Файл не найден', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  // PDF и картинки — показываем; всё остальное (вдруг html или svg) — только скачать, без выполнения.
  const inline = INLINE.test(f.type || '');
  return new Response(f.data, {
    headers: {
      'Content-Type': inline ? f.type : 'application/octet-stream',
      'Content-Disposition': inline ? 'inline' : 'attachment',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  const rest = url.pathname.slice(SCOPE.length);

  if (/^ics\/(visit-\d+|meds)\.ics$/.test(rest)) {
    e.respondWith(caches.open(ICS_CACHE).then((c) => c.match(url.href, { ignoreSearch: true }))
      .then((r) => r || new Response('Откройте экран ещё раз', { status: 404 })));
    return;
  }
  const doc = /^doc\/(\d+)$/.exec(rest);
  if (doc) {
    e.respondWith(docResponse(Number(doc[1])).catch(() => new Response('Файл не открылся', { status: 500 })));
    return;
  }
  if (rest === 'data.enc.json') return; // мимо кэша, прямо в сеть
  // Страница и файлы приложения — сначала из сети, без сети — из кэша.
  e.respondWith(networkFirst(req));
});

/** Свежий файл с сайта (с проверкой у сервера, cache: 'no-cache') → в кэш; сеть не ответила — из кэша. */
async function networkFirst(req) {
  const nav = req.mode === 'navigate';
  // Любая страница приложения — это index.html (как раньше); запрос страницы нельзя переслать с другими настройками.
  const key = nav ? new URL('./index.html', self.location).href : req;
  const c = await caches.open(CACHE);
  try {
    const r = await fetch(key, { cache: 'no-cache' });
    if (r.ok && r.type === 'basic') {
      c.put(key, r.clone()).catch(() => {});
      return r;
    }
    const m = await c.match(key, { ignoreSearch: true });
    return m || r;
  } catch {
    const m = await c.match(key, { ignoreSearch: true });
    return m || Response.error();
  }
}

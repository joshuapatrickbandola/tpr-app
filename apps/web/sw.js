// Opens the app without internet. The build fills in the version and file list (see offlineApp.ts).
// It never touches /api: saved lists, forms and unsent reports live in IndexedDB instead.
const CACHE = 'tpr-__VERSION__';
const FILES = __FILES__;
const PAGE = '/';
const WAIT = 3000; // on a weak signal, open the saved app after this

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([PAGE, ...FILES].map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('tpr-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  if (request.mode === 'navigate') event.respondWith(openPage(request));
  // Some servers add a Vary header, which would hide the saved file. Names are unique, so it doesn't matter.
  else event.respondWith(caches.match(request, { ignoreVary: true }).then((saved) => saved ?? fetch(request)));
});

// The newest page when the server answers in time, or the saved one.
async function openPage(request) {
  const saved = await caches.match(PAGE, { ignoreVary: true });
  const fresh = fetch(request).then((res) => (res.status >= 500 && saved ? saved : res));
  if (!saved) return fresh;
  const late = new Promise((resolve) => setTimeout(() => resolve(saved), WAIT));
  return Promise.race([fresh.catch(() => saved), late]);
}

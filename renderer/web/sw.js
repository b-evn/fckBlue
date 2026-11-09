// The reader, kept on the phone: every page and file it needs, so it opens with
// the PC off. The server fills in the list and its version; a new version is
// fetched whole the next time the PC answers, and the old one let go.
//
// Pages are asked of the PC first (so a change shows at once) and taken from
// here when it does not answer. Everything else comes from here. The API never
// does: the pages handle being offline themselves.

const VERSION = '__VERSION__';
const SHELL = [/* __SHELL__ */];
const CACHE = `fckblue-${VERSION}`;
const PAGES = new Set(['/', '/find', '/read']);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function page(request) {
  const url = new URL(request.url);
  const key = url.pathname === '/find' ? '/' : url.pathname;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 2500);
  try {
    const fresh = await fetch(request, { signal: abort.signal });
    if (fresh.ok) {
      const cache = await caches.open(CACHE);
      cache.put(key, fresh.clone());
    }
    return fresh;
  } catch {
    const kept = await caches.match(key);
    return kept || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/ping' || url.pathname === '/pair') return;
  if (request.mode === 'navigate' && PAGES.has(url.pathname)) {
    event.respondWith(page(request));
    return;
  }
  event.respondWith(caches.match(request, { ignoreSearch: true }).then((kept) => kept || fetch(request)));
});

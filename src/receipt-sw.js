/**
 * Keeps a receipt readable with no signal, once it has been seen.
 *
 * A digital receipt that needs the network to show itself is no use at a
 * returns desk in a basement, and the paper slip it replaced always worked.
 * So the first time a receipt loads it is stored, and from then on it opens
 * whether or not there is any connection.
 *
 * Only /receipt/ and /logo/ are touched. Everything else — the dashboard, the
 * tap URL, the webhooks — is passed straight through to the browser with no
 * respondWith, because a service worker that misbehaves keeps misbehaving
 * after the bug is fixed and the tap URL in particular must never be served
 * from a cache.
 */
const CACHE = 'tapreceipt-v1';
const MINE = (url) => url.pathname.startsWith('/receipt/')
  || url.pathname.startsWith('/logo/')
  // The save-and-share script. Without it a receipt reopened with no signal
  // would render but neither button would work.
  || /^\/receipt-[0-9a-f]+\.js$/.test(url.pathname);

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(Promise.resolve());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Drop caches from older versions so a fix actually reaches people.
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin || !MINE(url)) return;

  // Network first: a refunded receipt must show as refunded the moment there
  // is a connection, so the stored copy is a fallback and never preferred.
  event.respondWith((async () => {
    try {
      const fresh = await fetch(request);
      if (fresh && fresh.ok) {
        const cache = await caches.open(CACHE);
        cache.put(request, fresh.clone());
      }
      return fresh;
    } catch (err) {
      const stored = await caches.match(request, { ignoreSearch: false });
      if (stored) return stored;
      throw err;
    }
  })());
});

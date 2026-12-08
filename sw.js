// Network-first service worker.
// Online: always fetch the newest files (so a new deploy shows up right away)
//         and keep a copy in the cache.
// Offline: fall back to the cached copy.
// Supabase requests (data, login) are never touched or cached.

const CACHE = 'tracker-shell-v1';
const CDN = 'https://cdn.jsdelivr.net';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('tracker-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && url.origin !== CDN) return; // e.g. Supabase: let the browser handle it

  event.respondWith(networkFirst(req, sameOrigin));
});

async function networkFirst(req, sameOrigin) {
  const cache = await caches.open(CACHE);
  try {
    // 'no-cache' makes the browser re-check with the server instead of using its
    // own HTTP cache (GitHub Pages lets browsers keep files for 10 minutes).
    const fresh = sameOrigin
      ? await fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' })
      : await fetch(req);
    if (fresh.ok && (fresh.type === 'basic' || fresh.type === 'cors')) {
      cache.put(req, fresh.clone());
    }
    return fresh;
  } catch (err) {
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const shell = await cache.match('./') || await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

// Digit Face service worker
// Pages (index.html / navigations) are network-first so a new version shows up on the
// next visit; the icon and manifest are served from cache and refreshed in the
// background. Cross-origin requests (the web fonts) are left to the browser.
const SCOPE = self.registration.scope;
const PREFIX = 'digit-face:' + SCOPE + ':v';
const CACHE = PREFIX + '21';
const ROOT_PATH = new URL(SCOPE).pathname;
const PAGE = new URL('index.html', SCOPE).href;
const PAGE_PATH = new URL(PAGE).pathname;
const ASSETS = [PAGE, new URL('manifest.webmanifest', SCOPE).href, new URL('icon.svg', SCOPE).href,
  ...['advanced.js','vendor/landmarks.js','vendor/pico.js', 'vendor/model.js', 'portrait.js', 'motion.js', 'studio.js', 'controls.js', 'app.js', 'studio.css'].map(path => new URL(path,SCOPE).href)];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const cacheable = (res) => !!(res && res.ok && res.type === 'basic');

// Both entry URLs use the same offline copy, even after a query-string visit.
async function networkFirstPage(req, key) {
  const cache = await caches.open(CACHE).catch(() => null);
  try {
    const res = await fetch(req);
    if (cache && cacheable(res)) {
      try { await cache.put(key, res.clone()); } catch {}
    }
    return res;
  } catch (err) {
    const cached = cache && (await cache.match(key) || await cache.match(PAGE));
    if (cached) return cached;
    throw err;
  }
}

function staleWhileRevalidate(req, key, event) {
  const cache = caches.open(CACHE).catch(() => null);
  const cached = cache.then(c => c && c.match(key)).catch(() => null);
  const network = fetch(req);
  // Keep the worker alive through the write, including on cache misses.
  event.waitUntil(network.then(async res => {
    if (!cacheable(res)) return;
    const copy = res.clone();
    const c = await cache;
    if (c) await c.put(key, copy);
  }).catch(() => {}));
  return cached.then(hit => hit || network);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === PAGE_PATH || url.pathname === ROOT_PATH) {
    e.respondWith(networkFirstPage(req, PAGE));
  } else if (req.mode === 'navigate') {
    e.respondWith(networkFirstPage(req, req));
  } else if (ASSETS.includes(url.origin + url.pathname)) {
    e.respondWith(staleWhileRevalidate(req, url.origin + url.pathname, e));
  }
});

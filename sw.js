const scope = self.registration.scope;
const prefix = `caipuben:${scope}:`;
const version = `${prefix}v5`;
const assets = [
  './', './index.html', './style.css', './app.js', './route.js', './recipes.js', './updates.js', './app.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
].map(path => new URL(path, scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll(assets.map(url => new Request(url, { cache: 'reload' })))
  ).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== version) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (!assets.includes(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(version);
    return await cache.match(url.href) ?? fetch(request);
  })());
});

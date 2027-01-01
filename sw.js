const scope = self.registration.scope;
const prefix = `caipuben:${scope}:`;
const release = 'v12';
const version = `${prefix}${release}`;
const assets = [
  './', './index.html', './style.css', './app.js', './route.js', './recipes.js', './updates.js', './app.webmanifest',
  './fields.js', './recipe-view.js', './notes.js', './note-view.js',
  './photos.js', './photo-view.js',
  './home.js', './carousel.js',
  './orders.js', './order-view.js',
  './backup.js', './backup-view.js', './backup-schedule.js', './github.js', './upload.js',
  './restore.js',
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

self.addEventListener('message', event => {
  if (event.data?.type === 'shell-version') {
    event.source.postMessage({ type: 'shell-version', release });
  }
  if (event.data?.type !== 'repair-shell' || !event.ports[0]) return;
  const port = event.ports[0];
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(version);
      const missing = [];
      for (const url of assets) {
        if (!await cache.match(url)) missing.push(new Request(url, { cache: 'reload' }));
      }
      if (missing.length) await cache.addAll(missing);
      port.postMessage(true);
    } catch {
      port.postMessage(false);
    }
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

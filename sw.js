const CACHE_NAME = 'universal-pos-portal-pemilik-v6-4';
const ASSETS = ['./', './index.html', './style.css?v=6.4', './app.js?v=6.4', './manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Cache-first untuk fail app (offline selamanya selepas muat pertama),
// stale-while-revalidate supaya versi baharu masuk senyap bila ada internet.
self.addEventListener('fetch', (e) => {
  const url = e.request.url;
  if (url.includes('script.google.com')) return;
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const network = fetch(e.request).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => cached || caches.match('./index.html'));
      return cached || network;
    })
  );
});

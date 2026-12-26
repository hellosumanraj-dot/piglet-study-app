// Network first, so updates show up at once; the saved copy is used when offline
const C = 'piglet-v6', FILES = ['/', '/sync.js', '/manifest.json', '/privacy', '/terms', '/icon-180.png', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(FILES))); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !FILES.includes(u.pathname)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(C).then(c => c.put(u.pathname, copy)); } return r; }).catch(() => caches.match(u.pathname)));
});

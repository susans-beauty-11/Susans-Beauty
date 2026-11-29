/* Susan's Beauty Consulting — Lightweight $0 Installable PWA Service Worker */
const CACHE_NAME = 'sbc-brand-assets-v2';
const BRAND_ASSETS = [
  '/favicon.ico?v=2',
  '/logo192.png?v=2',
  '/logo512.png?v=2',
  '/apple-touch-icon.png?v=2',
  '/manifest.json?v=2'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(BRAND_ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Network-first strategy: ensures Stripe, Boutique, Auth & Tina AI are ALWAYS live and fresh
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/webhook')) return;

  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

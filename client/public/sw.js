/* eslint-disable no-restricted-globals */
// Susan's Beauty Consulting — Network-First Sanctuary Service Worker (v3)
const CACHE_NAME = 'sbc-sanctuary-v3';
const PRECACHE_ASSETS = [
  '/manifest.json',
  '/logo192.png',
  '/logo512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (!data) return;
  if (data === 'SKIP_WAITING' || data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (data === 'CLEAR_ALL_CACHES' || data.type === 'CLEAR_ALL_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // Only handle same-origin HTTP(S) requests
  if (url.origin !== self.location.origin) return;

  const pathname = url.pathname.toLowerCase();

  // Strictly bypass Service Worker cache for live APIs, webhooks, auth, and sw.js itself
  if (
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/webhook/') ||
    pathname === '/webhook' ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/socket.io/') ||
    pathname === '/sw.js'
  ) {
    return;
  }

  const acceptHeader = request.headers.get('accept') || '';
  const isNavigation =
    request.mode === 'navigate' ||
    acceptHeader.includes('text/html') ||
    pathname === '/' ||
    pathname.endsWith('.html');

  // 1. HTML Navigations: NETWORK-FIRST so deployments always load the latest JS bundle hashes
  if (isNavigation) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((networkRes) => {
          if (networkRes && networkRes.ok && networkRes.type === 'basic') {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return networkRes;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const fallbackIndex = await caches.match('/');
          if (fallbackIndex) return fallbackIndex;
          return new Response(
            '<!doctype html><html><body style="font-family:Georgia,serif;text-align:center;padding:48px;background:#FAF6F3;color:#5C5454;"><h2>Sanctuary Offline ✧</h2><p>Please check your internet connection and refresh.</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // 2. Static Assets (JS/CSS/Images/Fonts): Cache-first with background revalidation & strict MIME safety
  event.respondWith(
    caches.match(request).then((cachedRes) => {
      const networkFetch = fetch(request)
        .then((networkRes) => {
          const contentType = (networkRes.headers.get('content-type') || '').toLowerCase();
          const isStaticScriptOrStyle = pathname.endsWith('.js') || pathname.endsWith('.css');
          const isUnexpectedHtml = isStaticScriptOrStyle && contentType.includes('text/html');
          if (networkRes && networkRes.ok && networkRes.type === 'basic' && !isUnexpectedHtml) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return networkRes;
        })
        .catch(() => cachedRes);

      return cachedRes || networkFetch;
    })
  );
});

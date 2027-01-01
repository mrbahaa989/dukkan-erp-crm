const CACHE_NAME = 'dukkan-shell-v1.9.0-r7';
const APP_SHELL = [
  '/',
  '/index.html',
  '/style.css',
  '/fonts.css',
  '/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2',
  '/fonts/ibm-plex-sans-arabic-arabic-700-normal.woff2',
  '/saas-boot.js',
  '/i18n.js',
  '/app.js',
  '/pos-ui.js',
  '/core-pages.js',
  '/pages-ops.js',
  '/pages-saas.js',
  '/ux.js',
  '/pages.js',
  '/pages-owner.js',
  '/pages-fin.js',
  '/pages-sys.js',
  '/pages-crm.js',
  '/pages-orders.js',
  '/shortcuts.js',
  '/pages-ai.js',
  '/pages-restaurant.js',
  '/pages-commerce.js',
  '/pages-commerce-cloud.js',
  '/pages-launch.js',
  '/pages-enterprise-ops.js',
  '/pages-enterprise.js',
  '/pages-command.js',
  '/pages-growth.js',
  '/pages-growth-ops.js',
  '/rep-bluetooth.js',
  '/osm-map.js',
  '/rep-native.js',
  '/pages-reps.js',
  '/pages-rep-app.js',
  '/sync-client.js',
  '/sw-register.js',
  '/favicon.svg',
  '/brand-logo.svg',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/icon-180.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('dukkan-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Network-first for app shell & assets so updates always appear immediately;
// fall back to cached copy only when offline.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/hooks/')) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') return (await caches.match('/index.html')) || Response.error();
        return Response.error();
      })
  );
});

/* Studious-Ai service worker — app shell caching + offline support. */
const VERSION = 'v8';
const CACHE = `studious-ai-${VERSION}`;
const API_CACHE = `studious-ai-api-${VERSION}`;

const PRECACHE = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
];

const API_PREFIXES = ['/api/meetings', '/api/notes'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Cache each asset separately so a single 404 doesn't abort the install.
      await Promise.all(
        PRECACHE.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: 'reload' }));
          } catch (error) {
            console.warn('Precache failed:', url, error.message);
          }
        })
      );
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // API reads: network-first, falling back to the last successful response so
  // meetings and notes remain readable offline. Writes always go to the network.
  const isApiRead =
    request.method === 'GET' &&
    API_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));

  if (isApiRead) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(API_CACHE);
        try {
          const fresh = await fetch(request);
          if (fresh.ok) {
            try {
              await cache.put(request, fresh.clone());
              const keys = await cache.keys();
              if (keys.length > 30) await cache.delete(keys[0]);
            } catch {
              // Cache writes (e.g. quota) shouldn't fail the request itself.
            }
          }
          return fresh;
        } catch {
          return (await cache.match(request)) || Response.error();
        }
      })()
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(CACHE);
          await cache.put('/', fresh.clone()).catch(() => {});
          return fresh;
        } catch {
          return (await caches.match(request)) || (await caches.match('/')) || Response.error();
        }
      })()
    );
    return;
  }

  // Cache-first with background revalidation for static assets.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);

      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
          return response;
        })
        .catch(() => null);

      if (cached) {
        // Revalidate in the background; the cached copy is served immediately.
        void network;
        return cached;
      }

      const response = await network;
      return response || Response.error();
    })()
  );
});
// Service Worker for EA Mobile Connect App
//
// v2 fixes the black screen after a deployment:
// The previous worker precached '/' and served every GET cache-first, including the HTML shell and its script. After a new
// build replaced the hashed JavaScript bundle, the cached old HTML kept asking for the old bundle; the server answered the
// missing .js path with the SPA HTML (200, text/html) and the app never mounted (empty #root on a black body).
//
// Rules now:
//   - the cache name is EMC's own and versioned (the old tradeport-ea-v1 / tradeport-ea-static-v1 caches are deleted);
//   - navigations and the HTML shell are network-first, cached only as the offline fallback;
//   - the shell and its current entry bundle are warmed during install, so the first visit also works offline;
//   - cache-first stays only for static assets, and an HTML answer is never stored under a script or style URL.

const CACHE_VERSION = 'v2';
const RUNTIME_CACHE = `emc-static-${CACHE_VERSION}`;
const SHELL_FALLBACK = '/index.html';

// Files that never carry a build hash. '/' and '/index.html' are fetched network-first and warmed separately.
const PRECACHE_FILES = ['/manifest.json', '/favicon.ico'];

function isSameOrigin(url) {
    try { return new URL(url).origin === self.location.origin; } catch (e) { return false; }
}

function isCacheableAsset(request, response) {
    if (!response || response.status !== 200 || response.type !== 'basic') return false;
    const type = (response.headers.get('content-type') || '').toLowerCase();
    const dest = request.destination || '';
    // Never store the SPA fallback HTML under a script, style or document URL.
    if (type.indexOf('text/html') !== -1) return false;
    if ((dest === 'script' || dest === 'style') && type.indexOf('javascript') === -1 && dest === 'script') return false;
    return true;
}

// Fetch the current HTML shell and the entry bundle it points at, and store both. During install the worker is not
// controlling the page yet, so this is what makes the first visit usable offline and keeps the cached pair in sync.
async function warmShellAndEntry() {
    const res = await fetch(SHELL_FALLBACK, { cache: 'no-store' });
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (!res || res.status !== 200 || type.indexOf('text/html') === -1) return;
    const html = await res.clone().text();
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.put(SHELL_FALLBACK, res);
    const scripts = [];
    const re = /<script[^>]+src="([^"]+)"/g;
    let m;
    while ((m = re.exec(html))) scripts.push(m[1]);
    await Promise.all(scripts.map(async (src) => {
        try {
            const r = await fetch(src, { cache: 'reload' });
            if (isCacheableAsset({ destination: 'script' }, r)) await cache.put(src, r);
        } catch (e) { /* the entry is optional for install */ }
    }));
}

self.addEventListener('install', (event) => {
    console.log('EMC SW: Installing ' + CACHE_VERSION);
    // Ask to take over as soon as this version finishes installing. Called before the async warm-up so a page that
    // reloads mid-install (the old worker's update listener does exactly that) cannot leave the new worker waiting.
    self.skipWaiting();
    event.waitUntil(
        caches.open(RUNTIME_CACHE)
            .then((cache) => Promise.all(PRECACHE_FILES.map((url) => cache.add(url).catch(() => undefined))))
            .then(() => warmShellAndEntry().catch(() => undefined))
    );
});

self.addEventListener('activate', (event) => {
    console.log('EMC SW: Activating ' + CACHE_VERSION);
    event.waitUntil(
        caches.keys()
            .then((names) => Promise.all(names.map((name) => {
                if (name === RUNTIME_CACHE) return undefined;
                console.log('EMC SW: Deleting old cache', name);
                return caches.delete(name);
            })))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    if (!isSameOrigin(request.url)) return;
    if (request.url.indexOf('/api/') !== -1) return;

    const url = new URL(request.url);
    const isNavigation = request.mode === 'navigate' || request.destination === 'document' ||
        url.pathname === '/' || url.pathname === SHELL_FALLBACK;

    if (isNavigation) {
        // Network-first: a deploy is picked up on the next open; cache is only the offline fallback.
        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (response && response.status === 200 && response.type === 'basic') {
                        const copy = response.clone();
                        caches.open(RUNTIME_CACHE).then((cache) => cache.put(SHELL_FALLBACK, copy)).catch(() => undefined);
                    }
                    return response;
                })
                .catch(() => caches.match(SHELL_FALLBACK).then((cached) => cached || caches.match('/')))
        );
        return;
    }

    // Static assets: cache-first, then network; only a real non-HTML 200 is stored.
    event.respondWith(
        caches.match(request).then((cached) => {
            if (cached) return cached;
            return fetch(request)
                .then((response) => {
                    if (isCacheableAsset(request, response)) {
                        const copy = response.clone();
                        caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
                    }
                    return response;
                })
                .catch(() => new Response('', { status: 504, statusText: 'Offline' }));
        })
    );
});

// Handle messages from the main thread
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

// Background sync for when the app comes back online
self.addEventListener('sync', (event) => {
    if (event.tag === 'background-sync') {
        console.log('Service Worker: Background sync triggered');
    }
});

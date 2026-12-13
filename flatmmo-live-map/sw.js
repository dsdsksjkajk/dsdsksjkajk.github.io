// Offline helper for the installed app. The site itself is always fetched fresh when online (so new uploads show up
// straight away) and kept as a fallback for when you're offline. Map pictures from flatmmo.com are kept after the first
// time, so they load instantly. Firebase data is never touched here.
const SITE = 'livemap-site-v3', PICS = 'livemap-pics-v1', MAX_PICS = 250;
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
    e.waitUntil((async () => {
        for (const k of await caches.keys()) if (![SITE, PICS].includes(k)) await caches.delete(k);
        await self.clients.claim();
    })());
});
self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    // never touch the userscript: Tampermonkey has to see it arrive from the network to offer "Install"
    if (/\.user\.js$/.test(url.pathname)) return;
    if (url.origin === location.origin) {   // the site: network first, cached copy when offline
        e.respondWith((async () => {
            try {
                // no-cache: always ask GitHub for the newest copy (a quick check when nothing changed), so an upload shows
                // up straight away instead of after the browser's own 10-minute copy runs out
                const res = await fetch(req, { cache: 'no-cache' });
                if (res.ok) { const c = await caches.open(SITE); c.put(req, res.clone()); }
                return res;
            } catch (err) {
                const hit = await caches.match(req, { ignoreSearch: true });
                if (hit) return hit;
                if (req.mode === 'navigate') { const home = await caches.match('./', { ignoreSearch: true }); if (home) return home; }
                throw err;
            }
        })());
        return;
    }
    if (url.hostname === 'flatmmo.com' && url.pathname.startsWith('/images/')) {   // game pictures: cache first
        e.respondWith((async () => {
            const c = await caches.open(PICS);
            const hit = await c.match(req);
            if (hit) return hit;
            const res = await fetch(req);
            if (res.ok || res.type === 'opaque') {
                await c.put(req, res.clone());
                const keys = await c.keys();
                for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PICS))) await c.delete(k);
            }
            return res;
        })());
    }
});

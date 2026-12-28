/*
 * CreateSphere service worker.
 *
 * The goal is narrow and worth stating: a returning visitor should download almost nothing. Not "should be fast
 * thanks to a cache" — should make approximately zero network requests for the app shell, and none at all for
 * assets that cannot have changed, because their names contain a hash of their contents.
 *
 * Three rules, in order of how much they are worth:
 *
 *   1. /assets/* is cache-first, forever. Every file there is content-hashed, so a cache hit is not a guess: the
 *      URL itself proves the bytes are right. A deploy produces new URLs, so nothing stale is ever addressable.
 *   2. Navigations are network-first with a cached shell fallback. A deploy must be picked up immediately, and the
 *      shell is the one thing that must never be stale — but if the network is down, an offline page shell beats a
 *      browser error every time.
 *   3. /api/* is never cached here. The API has its own, correct policy (ETag + explicit cache headers) and a
 *      service worker second-guessing it is how people end up looking at someone else's data, or their own stale
 *      data, with no way to tell.
 *
 * PRECACHE and VERSION are injected by the build (vite.config.ts). An empty precache list is a valid build — the
 * worker then simply caches assets as they are first requested.
 */
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;

const SHELL_CACHE = `shell-${VERSION}`;
const ASSET_CACHE = `assets-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // addAll rejects the whole install if any single file 404s, which would leave the app with no service worker
      // at all. Each file is added individually so one missing asset costs one asset.
      await Promise.all(
        PRECACHE.map((url) => cache.add(url).catch(() => undefined)),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Drop caches from previous builds. Their asset URLs no longer exist, so keeping them only wastes quota.
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n !== SHELL_CACHE && n !== ASSET_CACHE).map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // A service worker that caches a cross-origin response is a service worker that can serve someone else's data.
  if (url.origin !== self.location.origin) return;

  // The API is explicitly not our business. Its own headers decide what may be reused.
  if (url.pathname.startsWith("/api/")) return;

  // Content-hashed assets: the name is the proof, so answer from cache without asking the network.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })(),
    );
    return;
  }

  // Navigations: fresh HTML when the network cooperates, offline shell when it does not.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            const cache = await caches.open(SHELL_CACHE);
            cache.put("/index.html", response.clone());
          }
          return response;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          return (await cache.match("/index.html")) ?? Response.error();
        }
      })(),
    );
    return;
  }

  // Everything else (icons, manifest, fonts requested outside /assets): cache-first, refreshed in the background.
  event.respondWith(
    (async () => {
      const cache = await caches.open(ASSET_CACHE);
      const hit = await cache.match(request);
      if (hit) return hit;
      try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      } catch {
        return hit ?? Response.error();
      }
    })(),
  );
});

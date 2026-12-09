/* Stokka service worker: keeps the app shell available on flaky warehouse Wi-Fi.
   Strategy: static assets are cache-first (they are content-hashed); page navigations are
   network-first with a cached copy, then an offline page, as fallback. */
const VERSION = "v3";
const STATIC = `stokka-static-${VERSION}`;
const PAGES = `stokka-pages-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(PAGES).then((c) => c.addAll(["/offline.html", "/icon.svg"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith("halden-") || k.startsWith("stokka-")) && k !== STATIC && k !== PAGES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* The handheld screens are asked for by the app once it is signed in: each page and the scripts it needs are saved,
   so the device can be switched on and used with no connection at all. */
const ASSET = /\/_next\/static\/[^"'\\\s)]+/g;
async function warm(urls) {
  const pages = await caches.open(PAGES), statics = await caches.open(STATIC);
  for (const u of urls) {
    try {
      const res = await fetch(u, { credentials: "include", cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) continue;
      const html = await res.clone().text();
      await pages.put(new Request(u), res);
      for (const a of new Set(html.match(ASSET) || [])) {
        if (await statics.match(a)) continue;
        try { const r = await fetch(a); if (r.ok) await statics.put(a, r); } catch (e) { /* try again next time */ }
      }
    } catch (e) { /* offline now: the next start tries again */ }
  }
}
self.addEventListener("message", (event) => {
  const d = event.data;
  if (d && d.type === "warm" && Array.isArray(d.urls)) event.waitUntil(warm(d.urls.filter((u) => typeof u === "string" && u.startsWith("/handheld"))));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            // Clone before the page starts reading the body, or the copy fails with "body already used".
            const copy = res.clone();
            event.waitUntil(caches.open(PAGES).then((c) => c.put(req, copy)));
          }
          return res;
        })
        .catch(async () => (await caches.match(req, { ignoreVary: true })) || (await caches.match(url.pathname, { ignoreVary: true })) || (await caches.match("/offline.html")))
    );
  }
});

/* TiTech Authenticator: lets the page open with no connection. Codes are computed on the device, so nothing here touches the network
   except fetching the page itself. Page loads are network-first with a saved copy as fallback; static files are cache-first. */
const VERSION = "v1";
const CACHE = `titech-auth-${VERSION}`;
const SHELL = ["/authenticatorapp", "/authenticatorapp.webmanifest", "/authenticatorapp/icon.svg", "/authenticatorapp/icon-192.png"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("titech-auth-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy))); }
      return res;
    }).catch(async () => (await caches.match(req)) || (await caches.match("/authenticatorapp"))));
  }
});

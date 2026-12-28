// Only a public recovery page. Never store application pages, receipts or API responses.
const prefix = "lumapos-recovery-";
const cacheName = prefix + "v3";
const fallback = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.add(new Request(fallback, { credentials: "omit", cache: "reload" }))
  ));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(prefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith((async () => {
    let response;
    try {
      response = await fetch(request);
      // A gateway outage can return a normal HTTP response while the device is online.
      if (!/^\/pos\/?$/.test(url.pathname) || ![502, 503, 504].includes(response.status)) return response;
    } catch { /* Reuse only the public recovery screen. */ }
    return (await caches.match(fallback, { cacheName })) || response || Response.error();
  })());
});

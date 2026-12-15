// Idea2Launch service worker: makes the site installable as an app and opens fast.
// Pages always come from the network when online (so updates show straight away);
// the cached copy is only used when offline. Supabase data is never cached.
const CACHE = "idea2launch-v1";
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/logo.png", "/favicon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => { if (res.ok && !/^\/(oauth|api)\//.test(url.pathname)) keepPage(res.clone()); return res; })
        .catch(() => caches.match("/")),
    );
    return;
  }

  // Built files have a content hash in their name, so a cached copy is always right.
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});

// Save the page for offline use. When it changed (a new release), drop the old release's
// files from the cache, keeping the ones the new page names; its other files are cached again as used.
async function keepPage(res) {
  const c = await caches.open(CACHE);
  const old = await c.match("/");
  const [html, oldHtml] = await Promise.all([res.clone().text(), old ? old.text() : ""]);
  await c.put("/", res);
  if (!oldHtml || html === oldHtml) return;
  const keep = new Set(html.match(/\/assets\/[^"' )>]+/g) ?? []);
  for (const k of await c.keys()) {
    const path = new URL(k.url).pathname;
    if (path.startsWith("/assets/") && !keep.has(path)) await c.delete(k);
  }
}

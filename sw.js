/* Service Worker der Ernährungs-App: App-Dateien offline verfügbar machen. Aufrufe an den Daten-Hub (hub.ruecker-cloud.de) laufen nie über den Cache.
   Seite: zuerst Netz (damit Updates ankommen), sonst Cache. Übrige App-Dateien: Cache, sonst Netz. */
const CACHE = "ernaehrung-hub-automationszeit-1";
const FILES = ["./", "index.html", "manifest.webmanifest", "icon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("ernaehrung-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
        const r = await fetch(req, { signal: ctl.signal }); clearTimeout(t);
        if (r.ok) { const c = await caches.open(CACHE); c.put("index.html", r.clone()); }
        return r;
      } catch (err) { return (await caches.match("index.html", { ignoreSearch: true })) || (await caches.match("./")) || Response.error(); }
    })());
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});

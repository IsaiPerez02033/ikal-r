// Guarda la página para que el juego abra sin internet. Los archivos pesados los guarda pagina.js.
const CAJA = "ikal-pagina-ca9e8786bf";
const FIJOS = ["./","pagina.js","programas.js","paquete.js","letra.woff2","logo.webp","icono-180.png","icono-192.png","motor-f292fb41e1.js","motor-f292fb41e1.audio.worklet.js","motor-f292fb41e1.audio.position.worklet.js"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CAJA).then((c) => c.addAll(FIJOS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("ikal-pagina-") && k !== CAJA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.includes("/d/") || u.pathname.endsWith("m.bin")) return;
  // Primero lo nuevo; si no hay red, lo guardado.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(CAJA).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("./"))));
});

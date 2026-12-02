/* Service worker simples: cache dos arquivos estáticos para navegação offline. */
const CACHE = "rv-vitoria-v16";
const CORE = [
  "./",
  "./index.html",
  "./pdv.html",
  "./manifest.webmanifest",
  "./favicon.png",
  "./assets/css/style.css?v=10",
  "./assets/css/pdv.css?v=4",
  "./assets/vendor/supabase/supabase.js",
  "./assets/js/products.js?v=6",
  "./assets/js/supabase-config.js?v=1",
  "./assets/js/supabase-client.js?v=3",
  "./assets/js/account.js?v=2",
  "./assets/js/cart.js?v=5",
  "./assets/js/checkout.js?v=7",
  "./assets/js/main.js?v=6",
  "./assets/js/pdv/storage.js?v=2",
  "./assets/js/pdv/app.js?v=8",
  "./assets/images/logo.png",
  "./assets/images/hero.webp"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(request);
        return cached || caches.match("./index.html");
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && new URL(request.url).origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});

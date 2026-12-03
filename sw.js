const CACHE_NAME = "financas-pwa-v12";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/fonts/AmazDooMLeft.ttf"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // Se algum arquivo estiver faltando no GitHub, isso não pode derrubar a instalação inteira
      Promise.all(
        ASSETS.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {}))
      )
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Rede primeiro; se não houver internet, usa a cópia guardada.
// O pedido sempre revalida com o servidor (cache: "no-cache"): o GitHub Pages deixa o navegador
// guardar os arquivos por 10 minutos, e sem isso uma atualização demorava esse tempo para aparecer.
// Pedidos para outros sites (Google Apps Script, js-dos, DOOM...) não passam por aqui.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      try {
        const res = await fetch(req, { cache: "no-cache" });
        if (res.ok) {
          const copia = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copia)).catch(() => {});
        }
        return res;
      } catch {
        const guardado = await caches.match(req, { ignoreSearch: true });
        if (guardado) return guardado;
        if (req.mode === "navigate") {
          const inicio = await caches.match("./index.html");
          if (inicio) return inicio;
        }
        return Response.error();
      }
    })()
  );
});

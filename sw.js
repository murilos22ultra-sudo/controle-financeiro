/* Service worker do Controle financeiro.
   Guarda só a "casca" do app (HTML/CSS/JS/ícones) para abrir rápido e
   funcionar como aplicativo instalado. Nunca intercepta chamadas para
   api.github.com: os dados financeiros sempre vêm direto do GitHub. */
var CACHE = "controle-financeiro-v1";
var CASCA = [
  ".",
  "index.html",
  "styles.css",
  "app.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png"
];

self.addEventListener("install", function (evento) {
  evento.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(CASCA);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (evento) {
  evento.waitUntil(
    caches.keys().then(function (chaves) {
      return Promise.all(
        chaves
          .filter(function (chave) { return chave !== CACHE; })
          .map(function (chave) { return caches.delete(chave); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (evento) {
  var url = new URL(evento.request.url);
  if (evento.request.method !== "GET" || url.origin !== self.location.origin) {
    return; // api.github.com e qualquer outro domínio: rede direto, sem cache
  }
  evento.respondWith(
    fetch(evento.request)
      .then(function (resposta) {
        var copia = resposta.clone();
        caches.open(CACHE).then(function (cache) {
          cache.put(evento.request, copia);
        });
        return resposta;
      })
      .catch(function () {
        return caches.match(evento.request, { ignoreSearch: true });
      })
  );
});

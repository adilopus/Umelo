/**
 * Service worker UMELO.
 *
 * Раньше здесь кэшировался любой GET-ответ: страницы, картинки с чужих доменов,
 * всё подряд, без лимита и без срока. На телефоне такой кэш незаметно вырастал
 * до сотен мегабайт и мог отдавать старую страницу вместо новой.
 *
 * Теперь правила узкие:
 * - статика сборки (/_next/static) и локальные картинки — cache-first, они
 *   неизменяемые: имя файла меняется при каждой сборке;
 * - переходы по страницам — network-first: свежий HTML всегда важнее, кэш
 *   используется только когда сети нет;
 * - запросы API и всё остальное не перехватываются вообще.
 *
 * При смене CACHE_VERSION старые кэши удаляются при активации.
 */
const CACHE_VERSION = "umelo-v2";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const PAGES_CACHE = `${CACHE_VERSION}-pages`;
const PRECACHE = ["/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== PAGES_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/images/")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Чужие домены (фото Unsplash) браузер кэширует сам — в наш кэш не берём.
  if (url.origin !== self.location.origin) return;

  if (isStatic(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const clone = response.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put(request, clone));
            }
            return response;
          })
      )
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(PAGES_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match("/feed")) || Response.error())
    );
  }
});

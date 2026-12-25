/* OTTO — Crash Circuit: service worker per installabilità PWA e avvio offline. */
// La build di Vite sostituisce il marcatore con un id univoco: cambia il file
// sw.js a ogni rilascio, quindi il browser installa il nuovo worker e la PWA
// aggiorna cache e pagina invece di restare sulla versione precedente.
const BUILD_ID = "my26znsw-626domwq";
const BASE = new URL("./", self.location.href);

// Lo scope fa parte del nome della cache: produzione e anteprime sullo stesso
// dominio non devono cancellarsi a vicenda le cache durante l'attivazione.
function scopeKey(pathname) {
  let hash = 2166136261;
  for (let i = 0; i < pathname.length; i++) {
    hash ^= pathname.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

const CACHE_PREFIX = `otto-crash-circuit-${scopeKey(BASE.pathname)}-`;
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;
const INDEX_URL = new URL("index.html", BASE).href;
const FONT_CSS_URL = new URL("fonts.css", BASE).href;
const SW_URL = new URL("sw.js", BASE).href;
const CORE_FILES = [
  "favicon.svg",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
];

function copyTextResponse(text, source) {
  // Il corpo è già decodificato da response.text(): vanno rimossi gli header
  // di compressione/lunghezza originali, altrimenti il browser prova a
  // decomprimerlo di nuovo e la pagina resta vuota.
  const headers = new Headers(source.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  return new Response(text, {
    status: source.status,
    statusText: source.statusText,
    headers,
  });
}

async function precache() {
  const cache = await caches.open(CACHE_NAME);

  // L'HTML generato da Vite contiene i nomi con hash di JS e CSS: li leggiamo
  // dall'index per precaricare esattamente i bundle di questa build.
  const indexResponse = await fetch(INDEX_URL, { cache: "reload" });
  if (!indexResponse.ok) throw new Error(`index.html non raggiungibile (${indexResponse.status})`);
  const html = await indexResponse.text();
  await cache.put(INDEX_URL, copyTextResponse(html, indexResponse));

  const fontCssResponse = await fetch(FONT_CSS_URL, { cache: "reload" });
  if (!fontCssResponse.ok) throw new Error(`fonts.css non raggiungibile (${fontCssResponse.status})`);
  const fontCss = await fontCssResponse.text();
  await cache.put(FONT_CSS_URL, copyTextResponse(fontCss, fontCssResponse));

  const urls = new Set(CORE_FILES.map((file) => new URL(file, BASE).href));
  for (const match of html.matchAll(/(?:src|href)="(?:\.\/)?(assets\/[^"]+)"/g)) {
    urls.add(new URL(match[1], BASE).href);
  }
  for (const match of fontCss.matchAll(/url\((\.\/fonts\/[^)]+)\)/g)) {
    urls.add(new URL(match[1], BASE).href);
  }

  await cache.addAll([...urls]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    precache().then(() => {
      self.skipWaiting();
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BASE.pathname)) return;
  if (url.href === SW_URL) return;

  // Le navigazioni provano sempre la rete: online si aggiorna l'HTML,
  // offline si riapre l'ultima copia salvata. `no-store` evita che una
  // risposta HTTP in cache venga scambiata per una connessione riuscita.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(new Request(request.url, { cache: "no-store" }));
          if (fresh.ok) {
            const html = await fresh.clone().text();
            const cache = await caches.open(CACHE_NAME);
            await cache.put(INDEX_URL, copyTextResponse(html, fresh));
          }
          return fresh;
        } catch {
          const cached = await caches.match(INDEX_URL);
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // Asset con hash, font, icone e manifest: cache-first, con riempimento alla prima richiesta.
  event.respondWith(
    (async () => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const fresh = await fetch(request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, fresh.clone());
        }
        return fresh;
      } catch {
        return Response.error();
      }
    })(),
  );
});

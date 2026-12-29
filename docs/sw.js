// Service worker de Up to Wine (sin dependencias).
// - App shell (index, JS, fuentes, iconos): cache-first con actualización en background;
//   el JS va con hash en la URL, así que un index nuevo trae el bundle nuevo en la
//   siguiente apertura.
// - JSON de raw.githubusercontent: network-first con fallback a caché (complementa el
//   SWR de AsyncStorage: este solo cubre el arranque sin red total).
// - Imágenes jumpseller: cache-first con tope de ~100 entradas (se borra la más antigua).
// - Navegación offline: cualquier ruta desconocida sirve el index.html cacheado
//   (mismo rol que cumple 404.html online).
const SHELL = 'utw-shell-v5'; // v5: rediseño dic-2026 (Newsreader/Jost)
const DATA = 'utw-data-v1';
const IMGS = 'utw-imgs-v1';
const OCR = 'utw-ocr-v1';
const BASE = '/';
const INDEX = BASE + 'index.html';

// El deploy reemplaza PRECACHE con la lista real: index, bundle JS, fuentes usadas y logo.
const PRECACHE = ["/","/index.html","/_expo/static/js/web/entry-890f524f734b12b1e926f5ebbbac84fe.js","/assets/node_modules/@expo-google-fonts/instrument-serif/400Regular_Italic/InstrumentSerif_400Regular_Italic.4036d1c3db2f215c15e9c022fb4644c8.ttf","/assets/node_modules/@expo-google-fonts/jost/400Regular/Jost_400Regular.3ccf189874e82464a4233d9dccd41c97.ttf","/assets/node_modules/@expo-google-fonts/jost/500Medium/Jost_500Medium.090175d88161f36142c3b541783ca73b.ttf","/assets/node_modules/@expo-google-fonts/jost/600SemiBold/Jost_600SemiBold.50dcc642bc107b54d474ab83800ac187.ttf","/assets/node_modules/@expo-google-fonts/newsreader/400Regular/Newsreader_400Regular.b1d919187d5645f84124ef065868ba9e.ttf","/assets/node_modules/@expo-google-fonts/newsreader/400Regular_Italic/Newsreader_400Regular_Italic.f7b81d92eb42d85de96b6dc1c72d2c36.ttf","/assets/node_modules/@expo-google-fonts/newsreader/500Medium/Newsreader_500Medium.df89e83cfd4e37176dda53076a01b3b7.ttf"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => ![SHELL, DATA, IMGS, OCR].includes(k)).map((k) => caches.delete(k)),
    )).then(() => self.clients.claim()),
  );
});

// cache-first + refresco en background (stale-while-revalidate)
const swr = async (cacheName, req) => {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  const refresh = fetch(req).then((res) => {
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  }).catch(() => null);
  return cached || refresh.then((res) => res || Response.error());
};

const networkFirst = async (cacheName, req) => {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const cached = await cache.match(req);
    if (cached) return cached;
    throw e;
  }
};

const imageCacheFirst = async (req) => {
  const cache = await caches.open(IMGS);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && res.ok) {
    await cache.put(req, res.clone());
    // ponytail: tope simple — keys() viene en orden de inserción, borramos la más vieja
    const keys = await cache.keys();
    if (keys.length > 100) await cache.delete(keys[0]);
  }
  return res;
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Navegación (incluye rutas /vino/..., /fichas...): offline sirve el index cacheado
  // Paginas sueltas (cotizador.html, etc.) viven junto a la app pero no son la app:
  // van a la red, si no el iframe recibiria el index y el router diria 'Unmatched Route'.
  if (req.mode === 'navigate' && /\.html$/.test(url.pathname) && url.pathname !== INDEX) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      swr(SHELL, INDEX).catch(() => caches.match(INDEX)),
    );
    return;
  }
  // App shell: JS con hash, fuentes, iconos, manifest
  if (url.origin === self.location.origin) {
    e.respondWith(swr(SHELL, req));
    return;
  }
  // Datos del robot
  if (url.hostname === 'raw.githubusercontent.com') {
    e.respondWith(networkFirst(DATA, req));
    return;
  }
  // Fotos de vinos y portadas
  if (/jumpseller\.com$/.test(url.hostname) || url.hostname === 'online.fliphtml5.com') {
    e.respondWith(imageCacheFirst(req));
    return;
  }
  // Escáner: worker/core/modelo español de tesseract (se bajan una vez, quedan para siempre)
  if (/(cdn\.jsdelivr\.net|unpkg\.com|tessdata\.projectnaptha\.com)$/.test(url.hostname)) {
    e.respondWith(
      caches.open(OCR).then(async (c) => (await c.match(req)) || fetch(req).then((res) => {
        if (res && res.ok) c.put(req, res.clone());
        return res;
      })),
    );
  }
});

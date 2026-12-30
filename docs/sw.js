// Service worker de Up to Wine (sin dependencias).
// - App shell (index, JS, fuentes, iconos): cache-first con actualización en background;
//   el JS va con hash en la URL, así que un index nuevo trae el bundle nuevo en la
//   siguiente apertura.
// - JSON de raw.githubusercontent: network-first con fallback a caché (complementa el
//   SWR de AsyncStorage: este solo cubre el arranque sin red total).
// - Imágenes jumpseller: cache-first con tope de ~100 entradas (se borra la más antigua).
// - Navegación offline: cualquier ruta desconocida sirve el index.html cacheado
//   (mismo rol que cumple 404.html online).
const SHELL = 'utw-shell-v6'; // v6: estética collage (Nunito Sans, papel)
const DATA = 'utw-data-v1';
const IMGS = 'utw-imgs-v1';
const OCR = 'utw-ocr-v1';
const BASE = '/';
const INDEX = BASE + 'index.html';

// El deploy reemplaza PRECACHE con la lista real: index, bundle JS, fuentes usadas y logo.
const PRECACHE = ["/","/index.html","/_expo/static/js/web/entry-9f0cb22c7b3b54562e08b1c93588b356.js","/assets/assets/brand/collage-caja.40519d38dcde84f92afb59208728eaac.webp","/assets/assets/brand/logotipo-blanco.56357c4e06085b47f853df279c0e24b8.png","/assets/assets/fonts/NunitoSansCondensed_1000Black.5d4d2e8d6054a6da897f8060e8c124f8.ttf","/assets/assets/fonts/NunitoSansCondensed_800ExtraBold.55b3648de31967bf9ebc7ce8e713f8cd.ttf","/assets/assets/fonts/NunitoSans_400Regular.72546f133f119ac4a28fd3ded1d7d35d.ttf","/assets/assets/fonts/NunitoSans_600SemiBold.28ae694783776d4cac70b4e77761effd.ttf","/assets/assets/fonts/NunitoSans_700Bold.f435e2f74aa4341eb999192ca42180f9.ttf"];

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

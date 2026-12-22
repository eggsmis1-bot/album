// Guarda la app y las fotos en el móvil. Con conexión usa siempre lo último publicado.
const CACHE = 'album:' + self.registration.scope;
const SHELL = ['./', 'visor.css', 'visor.js', 'pose.js', 'geometria.js', 'lector.js', 'manifest.webmanifest', 'iconos/192.png',
  'vendor/three.js', 'vendor/lector-qr.js', 'vendor/zxing_reader.wasm', 'vendor/letra.woff2'];
const full = (u) => new URL(u, self.registration.scope).href;

async function syncPhotos(album) {
  const cache = await caches.open(CACHE), want = new Set(album.photos.flatMap((p) => [p.file, p.video]).filter(Boolean).map((f) => full('fotos/' + f)));
  const have = new Set((await cache.keys()).map((r) => r.url));
  await Promise.allSettled([...want].filter((u) => !have.has(u)).map((u) => cache.add(u)));
  for (const u of have) if (u.startsWith(full('fotos/')) && !want.has(u)) await cache.delete(u);
}
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map((u) => new Request(full(u), { cache: 'reload' })));
  const r = await fetch(full('album.json'), { cache: 'reload' });
  if (!r.ok) throw new Error('album');
  await cache.put(full('album.json'), r.clone()); await syncPhotos(await r.json());
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  const key = url.origin + url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), saved = await cache.match(key);
    if (saved && key.startsWith(full('fotos/'))) return saved;
    const net = fetch(e.request).then(async (r) => {
      if (r.ok) { await cache.put(key, r.clone()); if (key === full('album.json')) e.waitUntil(r.clone().json().then(syncPhotos)); }
      return r;
    });
    if (!saved) return net;
    net.catch(() => {});
    // Con mala cobertura no espera más de 3 segundos.
    return Promise.race([net.then((r) => (r.ok ? r : saved), () => saved), new Promise((r) => setTimeout(r, 3000, saved))]);
  })());
});

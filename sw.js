// Lagekarte Service Worker: App offline + Kartenkacheln zwischenspeichern
const VERSION = 'lk-v62';
const APP = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/state.js', 'js/util.js', 'js/symbols.js', 'js/icons.js', 'js/gestures.js', 'js/mapmode.js', 'js/floormode.js', 'js/detect.js', 'js/sync.js', 'js/unit.js', 'js/rooms.js', 'js/planrooms.js', 'js/faxocr.js', 'js/record.js', 'js/kraefte.js', 'js/wetter.js', 'js/plaene.js', 'js/hydranten.js', 'js/e2e.js', 'js/afs.js', 'js/afspdf.js', 'js/qr.js', 'vendor/qr/qrcode.mjs', 'vendor/qr/jsQR.js', 'vendor/supabase/supabase.js', 'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/taktische-zeichen/RobotoSlab-Bold.woff', 'vendor/taktische-zeichen/einheiten.js', 'vendor/taktische-zeichen/fachaufgaben.js', 'vendor/taktische-zeichen/font-widths.js', 'vendor/taktische-zeichen/font.js', 'vendor/taktische-zeichen/funktionen.js', 'vendor/taktische-zeichen/grundzeichen.js', 'vendor/taktische-zeichen/index.js', 'vendor/taktische-zeichen/organisationen.js', 'vendor/taktische-zeichen/svg.js', 'vendor/taktische-zeichen/symbole.js', 'vendor/taktische-zeichen/taktisches-zeichen.js', 'vendor/taktische-zeichen/text.js', 'vendor/taktische-zeichen/types.js', 'vendor/taktische-zeichen/utils.js', 'vendor/taktische-zeichen/verwaltungsstufen.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  // Einsatzdoku (eingebettet)
  'doku/', 'doku/index.html', 'doku/config.js', 'doku/css/app.css', 'doku/js/fax.js', 'doku/js/core.js', 'doku/js/media.js', 'doku/js/cloud.js', 'doku/js/app.js',
  'doku/vendor/pdf-lib.min.js', 'doku/icons/logo.png',
];
const TILES = 'lk-tiles-v1';
const TILE_HOSTS = ['server.arcgisonline.com', 'tile.openstreetmap.org', 'sgx.geodatenzentrum.de'];
const MAX_TILES = 4000;

self.addEventListener('install', e => {
  // cache: 'reload' umgeht den HTTP-Cache, sonst kann eine Mischung aus alten und neuen Dateien entstehen
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(APP.map(u => new Request(u, { cache: 'reload' }))))
    // Übergang: Versionen vor v51 kennen die Freigabe noch nicht – dort einmalig sofort übernehmen
    .then(async () => { const n = k => +(k.match(/^lk-v(\d+)$/)?.[1] || 0), old = (await caches.keys()).filter(k => k !== VERSION).map(n).filter(Boolean);
      if (old.length && Math.max(...old) < 51) self.skipWaiting(); }));
  // Neue Version wartet, bis die App sie freigibt (nicht mitten im Einsatz neu laden)
});
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k !== TILES) await caches.delete(k);
    await self.clients.claim();
  })());
});

let putCount = 0;
async function trimTiles() {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const c = await caches.open(TILES);
      const hit = await c.match(req.url);
      if (hit && !(hit.type === 'opaque' && req.mode === 'cors')) return hit;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') {
          c.put(req.url, res.clone());
          if (++putCount % 200 === 0) trimTiles();
        }
        return res;
      } catch (err) {
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }
  if (url.origin === self.location.origin) {
    // App-Dateien: zuerst Netz (damit Updates sofort ankommen), nach 3,5 s oder offline aus dem Cache
    e.respondWith((async () => {
      const c = await caches.open(VERSION);
      const net = fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
      const quick = await Promise.race([net, new Promise(r => setTimeout(() => r('slow'), 3500))]);
      if (quick && quick !== 'slow') return quick;
      const hit = await c.match(req, { ignoreSearch: true });
      return hit || (await net) || (req.mode === 'navigate' ? c.match('index.html') : Response.error());
    })());
  }
});

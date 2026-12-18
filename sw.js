/**
 * Service Worker v2.1 za aplikaciju: Ayutthaya 19.12. – Biciklistički Vodič
 * Offline-First App Shell + CDN biblioteke/fontovi + preuzimanje 65 pločica karte otoka.
 */

const CACHE_VERSION = 'v2.1.0';
const APP_SHELL_CACHE = `ayutthaya-shell-${CACHE_VERSION}`;
const CDN_CACHE = `ayutthaya-cdn-${CACHE_VERSION}`;
const TILES_CACHE = `ayutthaya-tiles-v1`;
const MAX_CACHED_TILES = 500;

const LOCAL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

const EXTERNAL_CDN_ASSETS = [
  'https://cdn.tailwindcss.com',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/webfonts/fa-solid-900.woff2',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/webfonts/fa-regular-400.woff2',
  'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap'
];

async function safeCacheUrl(cache, url) {
  try {
    const response = await fetch(url, { cache: 'reload' });
    if (response && (response.ok || response.type === 'opaque')) {
      await cache.put(url, response);
      return true;
    }
  } catch (_) {
    try {
      const opaqueResp = await fetch(new Request(url, { mode: 'no-cors' }));
      if (opaqueResp) {
        await cache.put(url, opaqueResp);
        return true;
      }
    } catch (err) {
      console.warn('[SW] Predmemoriranje preskočeno:', url);
    }
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(APP_SHELL_CACHE);
      await Promise.allSettled(LOCAL_ASSETS.map((url) => safeCacheUrl(shellCache, url)));

      const cdnCache = await caches.open(CDN_CACHE);
      await Promise.allSettled(EXTERNAL_CDN_ASSETS.map((url) => safeCacheUrl(cdnCache, url)));

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([APP_SHELL_CACHE, CDN_CACHE, TILES_CACHE]);
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => (!validCaches.has(key) ? caches.delete(key) : Promise.resolve()))
      );
      await self.clients.claim();
    })()
  );
});

async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxItems) {
    const deleteCount = keys.length - maxItems;
    for (let i = 0; i < deleteCount; i++) {
      await cache.delete(keys[i]);
    }
  }
}

function isMapTileRequest(url) {
  return (
    url.hostname.includes('arcgisonline.com') ||
    url.hostname.includes('tile.openstreetmap.org')
  );
}

function isCdnOrFontRequest(url) {
  return (
    url.hostname.includes('cdn.tailwindcss.com') ||
    url.hostname.includes('unpkg.com') ||
    url.hostname.includes('cdnjs.cloudflare.com') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const shellCache = await caches.open(APP_SHELL_CACHE);
          shellCache.put('./index.html', fresh.clone());
          return fresh;
        } catch (_) {
          const shellCache = await caches.open(APP_SHELL_CACHE);
          return (
            (await shellCache.match(request, { ignoreSearch: true })) ||
            (await shellCache.match('./index.html')) ||
            (await shellCache.match('./'))
          );
        }
      })()
    );
    return;
  }

  if (isMapTileRequest(url)) {
    event.respondWith(
      (async () => {
        const tileCache = await caches.open(TILES_CACHE);
        const cachedTile = await tileCache.match(request);
        if (cachedTile) return cachedTile;

        try {
          const networkTile = await fetch(request);
          if (networkTile && (networkTile.ok || networkTile.type === 'opaque')) {
            tileCache.put(request, networkTile.clone());
            trimCache(TILES_CACHE, MAX_CACHED_TILES);
          }
          return networkTile;
        } catch (_) {
          const transparentPngBase64 =
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
          const bytes = Uint8Array.from(atob(transparentPngBase64), (c) => c.charCodeAt(0));
          return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
      })()
    );
    return;
  }

  if (isCdnOrFontRequest(url)) {
    event.respondWith(
      (async () => {
        const cdnCache = await caches.open(CDN_CACHE);
        const cached = await cdnCache.match(request);
        const fetchPromise = fetch(request)
          .then((networkResp) => {
            if (networkResp && (networkResp.ok || networkResp.type === 'opaque')) {
              cdnCache.put(request, networkResp.clone());
            }
            return networkResp;
          })
          .catch(() => null);

        return cached || (await fetchPromise);
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const shellCache = await caches.open(APP_SHELL_CACHE);
      const cached = await shellCache.match(request, { ignoreSearch: true });
      if (cached) return cached;

      try {
        const networkResp = await fetch(request);
        if (networkResp && networkResp.ok && url.origin === self.location.origin) {
          shellCache.put(request, networkResp.clone());
        }
        return networkResp;
      } catch (_) {
        return cached;
      }
    })()
  );
});

function degToTile(lat, lon, zoom) {
  const latRad = (lat * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (event.data.type === 'PRECACHE_AYUTTHAYA_TILES') {
    const mode = event.data.mode || 'esri';
    event.waitUntil(
      (async () => {
        const tileCache = await caches.open(TILES_CACHE);
        const urls = [];
        const bounds = { minLat: 14.3400, maxLat: 14.3650, minLon: 100.5440, maxLon: 100.5810 };

        for (const z of [13, 14, 15, 16]) {
          const minT = degToTile(bounds.maxLat, bounds.minLon, z);
          const maxT = degToTile(bounds.minLat, bounds.maxLon, z);
          for (let x = minT.x; x <= maxT.x; x++) {
            for (let y = minT.y; y <= maxT.y; y++) {
              if (mode === 'osm') {
                urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
              } else if (mode === 'sat') {
                urls.push(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`);
              } else {
                urls.push(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`);
              }
            }
          }
        }

        let completed = 0;
        for (const tileUrl of urls) {
          const already = await tileCache.match(tileUrl);
          if (!already) {
            await safeCacheUrl(tileCache, tileUrl);
          }
          completed++;
          if (event.source) {
            event.source.postMessage({
              type: 'PRECACHE_PROGRESS',
              completed,
              total: urls.length
            });
          }
        }

        if (event.source) {
          event.source.postMessage({
            type: 'PRECACHE_DONE',
            total: urls.length
          });
        }
      })()
    );
  }
});

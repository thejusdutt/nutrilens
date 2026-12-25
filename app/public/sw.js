/**
 * NutriLens service worker — offline-first.
 *
 * Strategy:
 *  - App shell (small, changes with releases): precached at install,
 *    cache-first at runtime. The build stamps its content hash as the version.
 *  - Models + data (large, immutable per release): runtime cache-first into a
 *    separate cache; fetched lazily by the inference worker (with progress UI)
 *    or eagerly via You → "Photos without a connection".
 *  - Navigations are always answered with the saved page.
 */

/** Stamped from this file and the precached file contents by tools/postbuild.mjs. */
const SHELL_VERSION = '__NUTRILENS_SHELL_VERSION__';
/**
 * Stamped from app/src/model-cache.js by tools/postbuild.mjs. Models are
 * versioned separately so a UI release never forces the camera to be downloaded again.
 */
const MODEL_CACHE = '__NUTRILENS_MODEL_CACHE__';
const SHELL_CACHE = `nutrilens-shell-${SHELL_VERSION}`;

/**
 * Everything the app needs to run with no network, and nothing it does not:
 * one missing file fails the install. tools/postbuild.mjs fails the build when
 * a file in it is neither here nor on its list of files the app never loads.
 */
const SHELL_ASSETS = [
  // The page. Never '/index.html': Cloudflare Pages answers that with a
  // redirect to '/', and a browser refuses to open a page from a saved redirect.
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/assets/index.js',
  '/assets/index.css',
  // The type system is not decoration: without these the app falls back to a
  // system font offline, and every figure loses the tabular alignment the
  // layout depends on.
  '/fonts/instrument-sans.woff2',
  '/assets/inference-worker.js',
  // ONNX Runtime web runtime (needed to run any model offline)
  '/ort/ort-wasm-simd-threaded.wasm',
  '/ort/ort-wasm-simd-threaded.mjs',
  // Small data files
  '/data/nutrition-db.json',
  '/data/nutrition-library.json',
  '/data/usda-foods.json',
  '/data/plate-foods.json',
  '/data/vocabulary.json',
  '/data/label-embeddings.json',
  '/data/label-embeddings.bin',
  // Trained linear probe: read alongside the text embeddings when naming a
  // region. Precached with them so offline naming is identical to online.
  '/data/probe.json',
  '/data/probe.bin',
  // What reads the camera's features: dish names, and the foods on an everyday plate.
  '/data/dishes.json',
  '/data/dishes.bin',
  '/data/plate.json',
  '/data/plate.bin',
  // Names the current barcode table. The table itself is ~4 MB and lives in
  // the model cache (see app/src/barcode-db.js), so it is not listed here.
  '/data/barcodes.json',
];

/**
 * Every version up to December 2026 saved the page as '/index.html', redirect
 * included, so on Cloudflare Pages the app opened once and never again. This
 * version replaces it only when all of it is here: 6 seconds on a fast line, 24
 * at 4 Mbit/s, and nobody looks at an error page that long. So first save the
 * old page again without the redirect. That needs no download: the old version
 * opens on the next visit, and this one arrives while it is in use.
 */
async function mendOldPages() {
  for (const name of await caches.keys()) {
    if (!name.startsWith('nutrilens-shell-')) continue;
    const cache = await caches.open(name);
    const page = await cache.match('/index.html');
    if (page?.redirected) {
      // The headers stay: without them the page loses its threads.
      await cache.put('/index.html', new Response(await page.blob(), { headers: page.headers }));
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await mendOldPages().catch(() => {}); // an old page beyond repair must not stop the new version
    const cache = await caches.open(SHELL_CACHE);
    const saves = await Promise.allSettled(SHELL_ASSETS.map(async (url) => {
      // Already saved by an attempt at this same version that a weak network cut
      // short. The cache is named after its contents, so the file is still right.
      if (await cache.match(url)) return;
      // `reload` prevents a new shell cache being populated from a stale HTTP cache.
      const response = await fetch(new Request(url, { cache: 'reload' }));
      if (!response.ok || response.redirected) throw new Error(`${url}: HTTP ${response.status}`);
      await cache.put(url, response);
    }));
    // All or nothing. A version that is missing a file must not replace the one
    // before it: activating deletes the old files, and offline there is nowhere
    // to get them back from. The browser tries again on the next visit.
    const failed = saves.find((save) => save.status === 'rejected');
    if (failed) throw failed.reason;
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const keep = new Set([SHELL_CACHE, MODEL_CACHE]);
    await Promise.all(names
      .filter((n) => n.startsWith('nutrilens-') && !keep.has(n))
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// NOTE: model prefetching is intentionally done page/worker-side via the
// Cache API (see app/src/model-cache.js): browsers terminate service workers
// mid-download on ~100 MB files, so the SW's job here is only to *serve* the
// caches.

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;

  // Model files: intercept only small metadata (.json). The ~10–100 MB .onnx
  // binaries are deliberately NOT intercepted — streaming them through the SW
  // dies when the browser terminates the SW mid-transfer. The inference worker
  // reads/writes them via the Cache API itself (cache-first), so offline works
  // without the SW ever touching those requests.
  // The barcode table is written to the model cache by the page itself; letting
  // the shell handler also copy it would store it twice and drop it every release.
  if (/^\/data\/barcodes-/.test(url.pathname)) return;
  if (url.pathname.startsWith('/models/')) {
    if (url.pathname.endsWith('.json')) {
      event.respondWith(cacheFirst(MODEL_CACHE, event.request));
    }
    return;
  }
  // The app is one page, whatever path it was opened under.
  if (event.request.mode === 'navigate') {
    event.respondWith(cacheFirst(SHELL_CACHE, new Request('/')));
    return;
  }
  event.respondWith(cacheFirst(SHELL_CACHE, event.request));
});

async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && !res.redirected) cache.put(request, res.clone());
  return res;
}

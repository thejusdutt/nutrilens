/**
 * Loading and saving the camera model and the barcode table, for the page and the
 * inference worker alike. public/sw.js only serves what is saved here: browsers may stop
 * a service worker in the middle of a large download.
 */

/**
 * Cache Storage name for model bytes. Stamped into the built service worker.
 * Saved files are never checked against the server again, so a changed model
 * needs a new name here; tools/postbuild.mjs fails the build if it is forgotten.
 */
export const MODEL_CACHE = 'nutrilens-models-v1';

/** Every model file the app loads. Photo analysis works offline when all are saved. */
export const MODELS = {
  recognizer: '/models/camera/model.bin',
};

/**
 * Files earlier versions saved and this one does not use: the camera as a 13 MB file, a 93 MB Food-101 classifier,
 * the 72 MB model the camera learned from, and one that traced outlines.
 */
export const RETIRED_MODELS = [
  '/models/camera/model.onnx',
  '/models/mobileclip-s2/onnx/vision_model_slim.onnx',
  '/models/swin-food101/onnx/model_int8.onnx',
  '/models/swin-food101/config.json',
  '/models/mobileclip-s2/onnx/vision_model_fp16.onnx',
  '/models/slimsam/onnx/vision_encoder_quantized.onnx',
  '/models/slimsam/onnx/prompt_encoder_mask_decoder_quantized.onnx',
];

/**
 * A device that had the models of an earlier version gets this version's without
 * being asked, so photos keep working offline, and then its space back. Nothing is
 * deleted before the replacement is saved.
 */
export async function replaceRetiredModels() {
  const cache = await caches.open(MODEL_CACHE);
  const old = (await Promise.all(RETIRED_MODELS.map(async (url) => (await cache.match(url)) && url))).filter(Boolean);
  if (!old.length) return;
  await saveModel(MODELS.recognizer);
  await Promise.all(old.map((url) => cache.delete(url)));
}

/** The file is not saved and there is no connection to get it: the one failure the user can fix. */
export class ModelUnavailableError extends Error {
  constructor(url, cause) {
    super(`${url.split('/').pop()} is not on this device and could not be downloaded`, { cause });
    this.name = 'ModelUnavailableError';
  }
}

/**
 * A model file as bytes, cache-first. Saves what it downloads, but a file that
 * cannot be saved (full disk) can still be used now.
 *
 * @param {string} url
 * @param {(loaded:number, total:number)=>void} [onProgress] Bytes so far / expected
 *   (total is 0 when the server sends no Content-Length).
 * @returns {Promise<Uint8Array>}
 */
export const loadModelBytes = (url, onProgress) => oneAtATime(url, async () => {
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  const hit = cache && await cache.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const bytes = await download(url, onProgress);
  if (cache) await store(cache, url, bytes).catch(() => {});
  return bytes;
});

/**
 * Make sure a model file is on this device, for later. Unlike loadModelBytes it
 * does not read a saved file back, and it fails when the file cannot be saved.
 */
export const saveModel = (url, onProgress) => oneAtATime(url, async () => {
  const cache = await caches.open(MODEL_CACHE);
  if (!await cache.match(url)) await store(cache, url, await download(url, onProgress));
});

/** @private The page and the worker may want the same file at once: the second waits and finds it saved. */
const oneAtATime = (url, get) => (globalThis.navigator?.locks ? navigator.locks.request(`nutrilens ${url}`, get) : get());

/** Are all of these files on this device? */
export async function modelsSaved(urls) {
  const cache = await caches.open(MODEL_CACHE);
  return (await Promise.all(urls.map((url) => cache.match(url)))).every(Boolean);
}

/** @private */
const store = (cache, url, bytes) => cache.put(url, new Response(bytes, {
  headers: { 'Content-Type': 'application/octet-stream' },
}));

/** @private */
async function download(url, onProgress) {
  try {
    return await stream(url, onProgress);
  } catch (err) {
    // fetch reports every kind of lost connection as a bare TypeError.
    throw err instanceof TypeError ? new ModelUnavailableError(url, err) : err;
  }
}

/**
 * @private Stream a whole file to bytes with throttled progress.
 * `no-store` bypasses the HTTP disk cache: large writes to it can fail with
 * ERR_CACHE_WRITE_FAILURE, and Cache Storage is our persistence layer anyway.
 * Length is deliberately NOT checked against Content-Length here — on hosts
 * that compress responses it reports the encoded size, not the decoded one.
 */
async function stream(url, onProgress) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  // SPA hosts answer a missing file with index.html and HTTP 200. Saved under
  // the file's name, that page would be trusted as its contents from then on.
  if (res.headers.get('Content-Type')?.startsWith('text/html')) throw new Error(`${url} is missing on the server`);
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    const now = Date.now();
    if (now - lastPost > 120) { // throttle UI-updating progress
      onProgress?.(loaded, total);
      lastPost = now;
    }
  }
  onProgress?.(loaded, total);
  const buf = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf;
}

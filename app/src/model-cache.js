/**
 * Model byte loading, shared by the page and the inference worker.
 *
 * Both sides need identical behaviour — cache-first through Cache Storage,
 * manifest-aware reassembly of split model files, and validation of what was
 * reassembled — so the logic lives here once. It used to be copied into both
 * places and the copies drifted: the page-side one skipped the length check,
 * so a short part response left zero padding in the buffer, cached it under
 * the plain URL, and the worker then trusted those corrupt bytes forever.
 *
 * public/sw.js does not import this: it is a classic service worker and only
 * *serves* these caches, it never writes model bytes (browsers terminate
 * service workers mid-transfer on ~100 MB bodies).
 */

/**
 * Cache Storage name for model bytes. Stamped into the built service worker.
 * Saved files are never checked against the server again, so a changed model
 * needs a new name here; tools/postbuild.mjs fails the build if it is forgotten.
 */
export const MODEL_CACHE = 'nutrilens-models-v1';

/** Every model file the app loads. Photo analysis works offline when all are saved. */
export const MODELS = {
  recognizer: '/models/mobileclip-s2/onnx/vision_model_slim.onnx',
  segmentEncoder: '/models/slimsam/onnx/vision_encoder_quantized.onnx',
  segmentDecoder: '/models/slimsam/onnx/prompt_encoder_mask_decoder_quantized.onnx',
};

/**
 * Files earlier versions saved and this one does not use: until December 2026 the
 * app carried a 93 MB Food-101 classifier, whose job the dish head learned, and a
 * slower export of the recognition model.
 */
export const RETIRED_MODELS = [
  '/models/swin-food101/onnx/model_int8.onnx',
  '/models/swin-food101/config.json',
  '/models/mobileclip-s2/onnx/vision_model_fp16.onnx',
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
export async function loadModelBytes(url, onProgress) {
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  const hit = cache && await cache.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const bytes = await download(url, onProgress);
  if (cache) await store(cache, url, bytes).catch(() => {});
  return bytes;
}

/**
 * Make sure a model file is on this device, for later. Unlike loadModelBytes it
 * does not read a saved file back, and it fails when the file cannot be saved.
 */
export async function saveModel(url, onProgress) {
  const cache = await caches.open(MODEL_CACHE);
  if (!await cache.match(url)) await store(cache, url, await download(url, onProgress));
}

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
    const manifest = await readManifest(url);
    return manifest
      ? await fetchParts(url, manifest, onProgress)
      : await fetchWhole(url, onProgress);
  } catch (err) {
    // fetch reports every kind of lost connection as a bare TypeError.
    throw err instanceof TypeError ? new ModelUnavailableError(url, err) : err;
  }
}

/**
 * Look for a `<url>.manifest.json` written by tools/split-models.mjs — static
 * hosts with per-file size caps (Cloudflare Pages: 25 MiB) serve the big models
 * pre-split. The manifest is validated rather than detected by 404: SPA-mode
 * hosts answer any missing path with index.html + HTTP 200, which would
 * otherwise get parsed as model bytes.
 * @private
 */
async function readManifest(url) {
  const res = await fetch(`${url}.manifest.json`, { cache: 'no-store' });
  if (!res.ok) return null; // whole-file host
  const m = await res.json().catch(() => null);
  return Number.isInteger(m?.parts) && Number.isInteger(m?.size) ? m : null;
}

/** @private Reassemble `<url>.pNN` parts into the original bytes. */
async function fetchParts(url, manifest, onProgress) {
  const buf = new Uint8Array(manifest.size);
  let off = 0;
  for (let i = 0; i < manifest.parts; i++) {
    const res = await fetch(`${url}.p${String(i).padStart(2, '0')}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${url} part ${i}: HTTP ${res.status}`);
    const part = new Uint8Array(await res.arrayBuffer());
    buf.set(part, off);
    off += part.length;
    onProgress?.(off, manifest.size);
  }
  // Must be exact: a short part leaves zeroes behind, and caching that would
  // hand every later load a silently corrupt model.
  if (off !== manifest.size) throw new Error(`${url}: reassembled ${off} of ${manifest.size} bytes`);
  return buf;
}

/**
 * @private Stream a whole file to bytes with throttled progress.
 * `no-store` bypasses the HTTP disk cache: ~100 MB writes to it can fail with
 * ERR_CACHE_WRITE_FAILURE, and Cache Storage is our persistence layer anyway.
 * Length is deliberately NOT checked against Content-Length here — on hosts
 * that compress responses it reports the encoded size, not the decoded one.
 */
async function fetchWhole(url, onProgress) {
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

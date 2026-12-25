/**
 * Inference worker: owns every ONNX session so the UI thread never blocks.
 *
 * Protocol (postMessage):
 *   → { type:'init', singleThread?:boolean }
 *   ← { type:'progress', label, loaded, total }   (repeated, bytes)
 *   ← { type:'ready' }
 *   → { type:'recognize', id, image:{data:ArrayBuffer,width,height}, whole?:boolean, around?:string }
 *       (whole: an entire photo; around: only what lies around the dish of this name on it)
 *   ← { type:'recognized', id, result }
 *   ← { type:'error', id?, message, unavailable:boolean }   (unavailable: a model is not on this device)
 */
// The plain WASM build, never '/webgpu' or the default entry: those load the
// asyncify or JSEP runtime, whose very large functions send Safari's compiler on
// iOS 26.2 into a loop that ends with the page being killed
// (microsoft/onnxruntime issue 26827). And it is far less
// to download. tools/postbuild.mjs fails a build that names another variant.
import * as ort from 'onnxruntime-web/wasm';
import {
  ZeroShotFoodClassifier, FoodRecognizer, DishHead, PlateHead, CloseHead, SizeHead, unpackModel,
} from '@nutrilens/food-recognition';
import { loadModelBytes, MODELS, ModelUnavailableError } from '../model-cache.js';

ort.env.wasm.wasmPaths = '/ort/';
/**
 * Multi-threaded WASM when the page is crossOriginIsolated (COOP/COEP served).
 * The page asks for a single thread after a failed start, because some phones
 * refuse the shared memory or the extra workers that threads need.
 */
function chooseThreads(singleThread) {
  const threaded = self.crossOriginIsolated && !singleThread;
  ort.env.wasm.numThreads = threaded ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  // A thread that never starts reports nothing; without a limit, neither would we.
  ort.env.wasm.initTimeout = threaded ? 60000 : 0;
}

let recognizer = null;

// Model bytes are read/written to Cache Storage directly from this worker (see
// ../model-cache.js): the Cache API has no service-worker lifetime limits (SWs
// get terminated mid-download on ~100 MB files), works before the page is
// SW-controlled, and makes repeat loads instant.

/** Model bytes, cache-first, reporting download progress to the page. */
const fetchWithProgress = (url, label) => loadModelBytes(
  url,
  (loaded, total) => postMessage({ type: 'progress', label, loaded, total }),
);

// Session factory that plugs pre-fetched bytes into the library loaders. WASM only, and a
// build of it with just the operations the camera uses: see tools/engine/build.sh.
const ortLike = {
  Tensor: ort.Tensor,
  InferenceSession: { create: (bytes) => ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }) },
};

/**
 * The trained linear probe, blended into region naming beside the text
 * embeddings. Two small files, no extra model: it reads the same MobileCLIP
 * embedding the zero-shot head already computes.
 *
 * Absent files are not an error — the app then runs on zero-shot alone, which
 * is what every build before this one did.
 */
async function loadProbe() {
  try {
    const meta = await fetch('/data/probe.json').then((r) => (r.ok ? r.json() : null));
    if (!meta) return null;
    const buf = await (await fetch('/data/probe.bin')).arrayBuffer();
    const all = new Float32Array(buf);
    const k = meta.classes.length;
    return {
      classes: meta.classes,
      weights: all.subarray(0, k * meta.dim),
      bias: all.subarray(k * meta.dim),
      index: new Map(meta.classes.map((c, i) => [c, i])),
      trusted: meta.trusted ? new Set(meta.trusted) : null,
      trustedWhole: meta.trustedWhole ? new Set(meta.trustedWhole) : null,
    };
  } catch {
    return null;
  }
}

/** What was learned on top of the model: naming dishes, and finding plain foods. Without its files the app falls back to zero-shot. */
async function loadHead(Head, file) {
  try {
    const meta = await fetch(`/data/${file}.json`).then((r) => (r.ok ? r.json() : null));
    return meta && new Head(meta, await (await fetch(`/data/${file}.bin`)).arrayBuffer());
  } catch (err) {
    console.warn(`[nutrilens-worker] ${file} head unavailable`, err?.message);
    return null;
  }
}

async function init() {
  console.log('[nutrilens-worker] init start');
  // All at once: on a phone the wait is for the network, and none of these needs another.
  const [vocab, embMeta, embBuf, probe, dishes, plate, close, size, model] = await Promise.all([
    fetch('/data/vocabulary.json').then((r) => r.json()),
    fetch('/data/label-embeddings.json').then((r) => r.json()),
    fetch('/data/label-embeddings.bin').then((r) => r.arrayBuffer()),
    loadProbe(), loadHead(DishHead, 'dishes'), loadHead(PlateHead, 'plate'), loadHead(CloseHead, 'close'), loadHead(SizeHead, 'size'),
    fetchWithProgress(MODELS.recognizer, 'food recognition').then(unpackModel),
  ]);
  const zs = await ZeroShotFoodClassifier.load(ortLike, model, {
    labels: vocab.map((v) => v.id), matrix: new Float32Array(embBuf), dim: embMeta.dim, logitScale: embMeta.logitScale,
  }, { probe });
  recognizer = new FoodRecognizer(zs, vocab, dishes, plate, close, size);
  console.log('[nutrilens-worker] ready');
  postMessage({ type: 'ready' });
}

const asRaw = (m) => ({ data: new Uint8ClampedArray(m.data), width: m.width, height: m.height });

let initPromise = null;

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      if (!initPromise) chooseThreads(msg.singleThread);
      initPromise ??= init();
      await initPromise;
    } else if (msg.type === 'recognize') {
      // Requests can race ahead of model loading (e.g. a button pressed while
      // the first download is still running) — queue behind init.
      await (initPromise ??= init());
      const image = asRaw(msg.image);
      const result = await (msg.around ? recognizer.lookAround(image, msg.around) : recognizer.recognize(image, { whole: !!msg.whole }));
      postMessage({ type: 'recognized', id: msg.id, result });
    }
  } catch (err) {
    postMessage({
      type: 'error', id: msg.id, message: err?.message ?? String(err), unavailable: err instanceof ModelUnavailableError,
    });
  }
};

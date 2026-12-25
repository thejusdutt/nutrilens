/**
 * Node-side runtime helpers for the evaluation harness: decode images with
 * sharp into the same RawImage record the browser produces, and construct the
 * recognizer from local model files — exercising the exact same library code
 * that ships in the PWA.
 */
import sharp from 'sharp';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';
import {
  SwinFoodClassifier, ZeroShotFoodClassifier, FusionScorer, FoodRecognizer, DishHead, PlateHead,
} from '@nutrilens/food-recognition';
import { ANALYSIS_SIDE } from '@nutrilens/image-preprocess';
import { NutritionEngine } from '@nutrilens/nutrition-engine';

export const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Decode any image file/buffer to a RawImage (RGBA), EXIF-rotated, at the one
 * resolution the app analyses at.
 *
 * Resized in both directions on purpose. This used to only shrink, matching an
 * older `maxSide` in the app, which meant the small web images most of the
 * benchmark fixtures are went through the pipeline untouched while a real phone
 * photo was always scaled down to the cap — so the harness was scoring a
 * resolution no user ever supplies. See ANALYSIS_SIDE.
 */
export async function decodeImage(input, fitSide = ANALYSIS_SIDE) {
  const img = sharp(input).rotate();
  const meta = await img.metadata();
  const scale = fitSide / Math.max(meta.width, meta.height);
  const pipeline = img.resize(Math.max(1, Math.round(meta.width * scale)));
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

/**
 * Load the trained linear probe, if it has been built and shipped.
 *
 * Returns null when the files are absent, so a clone that has not run
 * `npm run train:probe` still works — on zero-shot alone, exactly as before.
 * @param {string} dataDir @param {boolean} [enabled=true]
 */
export function loadProbe(dataDir, enabled = true) {
  if (enabled === false) return null;
  const metaPath = join(dataDir, 'probe.json');
  const binPath = join(dataDir, 'probe.bin');
  if (!existsSync(metaPath) || !existsSync(binPath)) return null;
  const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  const buf = readFileSync(binPath);
  const all = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const k = meta.classes.length;
  return {
    classes: meta.classes,
    weights: all.subarray(0, k * meta.dim),
    bias: all.subarray(k * meta.dim),
    index: new Map(meta.classes.map((c, i) => [c, i])),
    // `trusted` are the classes sound on tight region crops (trained on
    // hand-labelled crops, or measured to transfer). `trustedWhole` are the
    // additional classes worth blending only when the input is an entire
    // photograph. See ZeroShotFoodClassifier#blendProbe.
    trusted: meta.trusted ? new Set(meta.trusted) : null,
    trustedWhole: meta.trustedWhole ? new Set(meta.trustedWhole) : null,
  };
}

/**
 * The nutrition engine over every food the app can show, under the ids the app
 * uses: the camera's dishes, the dish library ("lib:…") and the USDA table ("usda:…").
 */
export function loadFoods() {
  const json = (f) => JSON.parse(readFileSync(join(root, 'app/public/data', f), 'utf8'));
  const db = json('nutrition-db.json');
  for (const [slug, f] of Object.entries(json('nutrition-library.json').foods)) db.foods[`lib:${slug}`] = f;
  const usda = json('usda-foods.json');
  for (const [name, id, , values, portions] of usda.foods) {
    const per100g = Object.fromEntries(usda.nutrients.map((k, i) => [k, values[i]]).filter(([, v]) => v != null));
    db.foods[`usda:${id}`] = { name, per100g, portions, prior: { servingG: portions[0]?.[1] ?? 100 } };
  }
  for (const f of json('plate-foods.json')) db.foods[f.id] = { ...db.foods[f.of], name: f.name, prior: { servingG: f.grams } };
  return new NutritionEngine(db);
}

/** Build the full FoodRecognizer from repo-local model + data files. */
export async function createRecognizer(opts = {}) {
  const models = join(root, 'app/public/models');
  const dataDir = join(root, 'app/public/data');
  const vocab = JSON.parse(readFileSync(join(dataDir, 'vocabulary.json'), 'utf8'));
  const embMeta = JSON.parse(readFileSync(join(dataDir, 'label-embeddings.json'), 'utf8'));
  const embBuf = readFileSync(join(dataDir, 'label-embeddings.bin'));
  const matrix = new Float32Array(embBuf.buffer, embBuf.byteOffset, embBuf.byteLength / 4);

  // The Food-101 classifier left the app in December 2026; run-eval.mjs still measures it.
  let swin = null; let labels = null;
  if (opts.swin) {
    const cfg = JSON.parse(readFileSync(join(root, 'tools/data/swin-food101/config.json'), 'utf8'));
    labels = Object.entries(cfg.id2label).sort((a, b) => a[0] - b[0]).map(([, l]) => l);
    swin = await SwinFoodClassifier.load(ort, join(root, `tools/data/swin-food101/onnx/model_${opts.swinVariant ?? 'int8'}.onnx`), labels, { temperature: opts.temperature ?? 1 });
  }
  const zs = await ZeroShotFoodClassifier.load(
    ort,
    join(models, 'mobileclip-s2/onnx/vision_model_slim.onnx'),
    { labels: vocab.map((v) => v.id), matrix, dim: embMeta.dim, logitScale: embMeta.logitScale },
    { probe: loadProbe(dataDir, opts.probe), probeAlpha: opts.probeAlpha },
  );
  const scorer = new FusionScorer(vocab, opts.fusion ?? {});
  const head = (Head, file) => {
    if (!existsSync(join(dataDir, `${file}.json`))) return null;
    const bin = readFileSync(join(dataDir, `${file}.bin`));
    return new Head(JSON.parse(readFileSync(join(dataDir, `${file}.json`), 'utf8')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  };
  const dishHead = opts.dishHead === false ? null : head(DishHead, 'dishes');
  const plateHead = opts.plateHead === false ? null : head(PlateHead, 'plate');
  return { recognizer: new FoodRecognizer(swin, zs, scorer, dishHead, plateHead), swin, zs, scorer, vocab, labels };
}

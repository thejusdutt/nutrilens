/**
 * App shell: theme, service worker, model worker, the photo-analysis pipeline,
 * navigation and settings. The diary, nutrition, progress, exercise and
 * my-food screens live in their own modules and are wired up at the bottom.
 */
import { toRawImage, crop, ANALYSIS_SIDE } from '@nutrilens/image-preprocess';
import { overlayMask, outlineMask } from '@nutrilens/food-segmentation';
import { PortionEstimator, maskAreaInsideEllipse, MIN_PLATE_CONFIDENCE } from '@nutrilens/portion-estimator';
import { NutritionEngine } from '@nutrilens/nutrition-engine';
import { buildPlate, regionCrop, findCompanions, findMissedCompanions, mainFirst, GOES_WITH } from '@nutrilens/plate-analyzer';
import { renderPlate, openAddDish, portionControl, REGION_COLORS } from './plate-ui.js';
import { makeEntry, normalizeEntry, toCSV } from '@nutrilens/diary';
import { saveMeal, deleteMeals, listMeals, dateKey, exportBackup, restoreBackup } from './db.js';
import {
  getProfile, setProfile, dailyGoal, suggestSlot, macroPctSum, macroKcal, mealWord, mealName, mealGoals,
  ACTIVITY, RATE,
} from './goals.js';
import {
  $, el, fill, fmt, show, view, toast, emit, on, openSheet, closeSheet,
  restoreSheetDepth, MACRO_COLORS,
  EU, WU, HU, toEnergyUnit, fromEnergyUnit, toWeightUnit, fromWeightUnit, toHeightUnit, fromHeightUnit,
} from './ui.js';
import {
  initFoods, addWideFoods, food as foodById, search as searchFoods, nutrients as nutrientsFor, nutrientMeta,
} from './foods.js';
import { fillNutritionCard } from './nutrients-ui.js';
import { renderToday, diaryDate, setDiaryDate, openAddMenu, initTodayActions } from './today.js';
import { renderNutrition } from './nutrition-view.js';
import { renderProgress, openWeightSheet } from './progress-view.js';
import { renderMyFoods } from './myfoods.js';
import { openExerciseSheet } from './exercise-view.js';
import {
  initBarcodeView, openBarcodeScanner, closeBarcodeScanner,
} from './barcode-scan.js';
import { saveModel, modelsSaved, replaceRetiredModels, MODELS } from './model-cache.js';
import { openBarcodeDb, warmBarcodeDb } from './barcode-db.js';
import { hydrateIcons } from './icons.js';
import { confidenceLevel, confidenceNeedsReview } from './confidence.js';
import InferenceWorker from './workers/inference-worker.js?worker';

// The static markup declares its icons by name; draw them before anything else,
// so the chrome is never briefly a row of empty boxes.
hydrateIcons();

// ---------------------------------------------------------------------------
// Theme + offline badge + service worker
// ---------------------------------------------------------------------------
const themePref = () => localStorage.getItem('theme') ?? 'auto';
function applyTheme() {
  const t = themePref();
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}
applyTheme();
$('btn-theme').onclick = () => {
  const cur = themePref();
  const isDark = document.documentElement.dataset.theme === 'dark'
    || (cur === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  localStorage.setItem('theme', isDark ? 'light' : 'dark');
  applyTheme();
  $('setting-theme').value = themePref();
};

const updateOffline = () => { $('offline-badge').hidden = navigator.onLine; };
addEventListener('online', updateOffline);
addEventListener('offline', updateOffline);
updateOffline();

/** Save the app itself for offline use. Does nothing once that has worked. */
const registerApp = () => (import.meta.env.DEV ? undefined : navigator.serviceWorker?.register('/sw.js'));

// ---------------------------------------------------------------------------
// Nutrition data
// ---------------------------------------------------------------------------
const json = (url, options) => fetch(url, options).then((r) => (r.ok ? r.json() : null));
let engine = null;
const dataReady = (async () => {
  const db = await fetch('/data/nutrition-db.json').then((r) => r.json());
  engine = new NutritionEngine(db);
  await initFoods(engine);
})();

/**
 * The dish library and the full USDA table: 0.9 MB, which is five seconds on a
 * slow phone connection. The diary does not need them, so it does not wait; search
 * fills in when they arrive and photo analysis waits for them. Missing or
 * unreadable is survivable: the app falls back to the core set.
 */
const allFoodsReady = dataReady.then(async () => {
  const [lib, usda] = await Promise.all(['/data/nutrition-library.json', '/data/usda-foods.json']
    .map((url) => json(url, { priority: 'low' }).catch(() => null)));
  addWideFoods(lib, usda);
  emit('foods');
});
// Saving the app downloads all of it again, so it waits for its turn on the line.
allFoodsReady.catch(() => {}).then(registerApp).catch((err) => console.warn('app not saved for offline use', err));

// ---------------------------------------------------------------------------
// Worker RPC
// ---------------------------------------------------------------------------
let worker = null;
let workerReady = null;
/** Set once the threaded runtime has failed here, so the next start does without it. */
let singleThread = false;
let rpcId = 0;
const pending = new Map();

/** A worker error in words the user can act on: a missing model names only a file. */
const workerError = (m) => Object.assign(new Error(m.unavailable
  ? 'This needs a model that is not on this device yet. Go online once, then use Settings → Photos without a connection → Download all models.'
  : m.message), { unavailable: m.unavailable });

/** Start the model worker, and once more on a single thread if threads are what failed. */
function ensureWorker() {
  workerReady ??= startWorker().catch((err) => {
    if (err.unavailable || singleThread) throw err;
    console.warn('model worker failed to start; trying again on one thread', err);
    singleThread = true;
    return startWorker();
  }).catch((err) => {
    // Clear the memo so a network blip during the first download does not
    // leave the app permanently broken until a reload.
    workerReady = null;
    throw err;
  });
  return workerReady;
}

function startWorker() {
  worker = new InferenceWorker();
  let started = false;
  const ready = new Promise((resolve, reject) => {
    const fail = (err) => {
      // It died in use: the next request starts another, asking less of the device.
      if (started) { workerReady = null; singleThread = true; }
      worker?.terminate();
      worker = null;
      state.imageEncoded = false;
      setModelStatus(null);
      for (const { reject: rej } of pending.values()) rej(err);
      pending.clear();
      reject(err);
    };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') {
        const pct = m.total ? (m.loaded / m.total) : 0;
        const text = `Downloading ${m.label}, once: ${(m.loaded / 1e6).toFixed(0)} of ${(m.total / 1e6).toFixed(0)} MB`;
        setModelStatus(text, pct);
        setSpinner(text, pct);
      } else if (m.type === 'ready') {
        setModelStatus(null);
        started = true;
        checkPhotosReady();
        resolve();
      } else if (m.type === 'sam-encoding') {
        setSpinner('Measuring portion…');
      } else if (m.type === 'auto-progress') {
        // interim notification, not the RPC result — must not resolve pending
        setSpinner(`Scanning the plate… ${m.done}/${m.total}`);
      } else if (m.type === 'error' && m.id == null) {
        fail(workerError(m));
      } else if (pending.has(m.id)) {
        const { resolve: res, reject: rej } = pending.get(m.id);
        pending.delete(m.id);
        setModelStatus(null); // whatever it had to download first is over
        if (m.type === 'error') rej(workerError(m)); else res(m);
      }
    };
    worker.onerror = (e) => fail(new Error(e.message || 'inference worker crashed'));
  });
  worker.postMessage({ type: 'init', singleThread });
  return ready;
}

async function rpc(msg, transfer = []) {
  await ensureWorker();
  return new Promise((resolve, reject) => {
    const id = ++rpcId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...msg, id }, transfer);
  });
}

// The pixel buffer is copied here and handed over, so the worker gets zero-copy
// receipt while the page keeps its own image intact for the canvas.
const rawToMsg = (raw) => ({ data: raw.data.buffer.slice(0), width: raw.width, height: raw.height });
const rpcImage = (msg) => rpc(msg, msg.image ? [msg.image.data] : []);

function setModelStatus(text, pct) {
  const node = $('model-status');
  if (!text) { node.hidden = true; return; }
  node.hidden = false;
  fill(node, el('div', null, text), pct != null && el('progress', { max: 1, value: pct }));
}
function setSpinner(text, progress = null) {
  const busy = text != null;
  $('spinner-progress').hidden = progress == null;
  if (progress != null) $('spinner-progress').value = progress;
  $('view-analyze').setAttribute('aria-busy', String(busy));
  if (!busy) { $('analyze-spinner').hidden = true; return; }
  $('spinner-text').textContent = text;
  $('analyze-spinner').hidden = false;
}

// ---------------------------------------------------------------------------
// Image intake: browse / drop / paste / camera
// ---------------------------------------------------------------------------
$('btn-browse').onclick = () => $('file-input').click();
$('file-input').onchange = (e) => { if (e.target.files[0]) startAnalysis(e.target.files[0]); e.target.value = ''; };

const dz = $('drop-zone');
dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragging'); });
dz.addEventListener('dragleave', () => dz.classList.remove('dragging'));
dz.addEventListener('drop', (e) => {
  e.preventDefault();
  dz.classList.remove('dragging');
  const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
  if (f) startAnalysis(f);
});
dz.addEventListener('click', (e) => { if (e.target === dz || e.target.closest('.drop-inner') === e.target) $('file-input').click(); });
addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
  if (f) startAnalysis(f);
});

let stream = null;
let facing = 'environment';
async function openCamera() {
  closeCamera(); // a second tap must not leave the first camera running
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 } } });
    $('camera-video').srcObject = stream;
    await goTo('camera');
  } catch {
    // iOS ignores the click below when the permission question took too long to
    // answer, so say what to do as well.
    toast('No camera access. Use “Choose a photo” instead.', { ms: 5000 });
    $('file-input').setAttribute('capture', 'environment');
    $('file-input').click();
    $('file-input').removeAttribute('capture');
  }
}
function closeCamera() { stream?.getTracks().forEach((t) => t.stop()); stream = null; }
$('btn-camera').onclick = openCamera;
$('btn-cam-cancel').onclick = () => history.back();
$('btn-cam-flip').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; closeCamera(); openCamera(); };
$('btn-shutter').onclick = () => {
  const video = $('camera-video');
  if (!video.videoWidth) return; // no picture yet
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  closeCamera();
  c.toBlob((b) => startAnalysis(b), 'image/jpeg', 0.92);
};

// ---------------------------------------------------------------------------
// Analysis state machine
// ---------------------------------------------------------------------------
const state = {
  raw: null,
  candidates: [],
  baseCandidates: [], // the same photo in the vocabulary regions are named in
  isFood: true,
  selectedId: null,
  seg: null,
  plate: null,
  portion: null,
  userGrams: null,
  servingLabel: null,
  imageEncoded: false,
  meal: null,
  saveDate: null,
};

let pendingPhotoContext = null;
/** Date and meal of the photo on screen, so trying again keeps them. */
let pendingSave = null;

function beginPhotoFlow(context = {}) {
  pendingPhotoContext = {
    date: context.date || diaryDate(),
    slot: context.slot || suggestSlot(),
  };
  goTo('home');
}

function discardAnalysis() {
  state.raw = null;
  state.candidates = [];
  state.selectedId = null;
  state.seg = null;
  state.plate = null;
  state.portion = null;
  state.userGrams = null;
  state.servingLabel = null;
  state.imageEncoded = false;
  state.meal = null;
  state.saveDate = null;
  pendingPhotoContext = null;
  $('btn-resume-analysis').hidden = true;
  analysisRun++; // whatever is still running for that photo no longer counts
  setSpinner(null);
}

/** Bumped per photo, so a slow side-dish check cannot land on the next one. */
let analysisRun = 0;

async function startAnalysis(blob) {
  const run = ++analysisRun;
  const context = pendingPhotoContext ?? { date: diaryDate(), slot: suggestSlot() };
  pendingPhotoContext = null;
  await goTo('analyze', { history: view() === 'camera' ? 'replace' : 'push' });
  resetResultUI();
  state.candidates = [];
  state.saveDate = context.date;
  pendingSave = context;
  $('save-slot').value = context.slot;
  setSpinner('Preparing photo…');
  let raw;
  try {
    raw = await toRawImage(blob, { fitSide: ANALYSIS_SIDE });
  } catch (err) {
    if (run !== analysisRun) return;
    console.warn('photo could not be decoded', err);
    state.raw = null;
    $('correction').hidden = true; $('plate-offer').hidden = true;
    for (const id of ['photo-canvas', 'overlay-canvas']) $(id).width = $(id).height = 0;
    setSpinner(null);
    showError('This browser cannot open that photo. iPhone HEIC photos often fail outside Safari: use a JPEG or PNG, or take the picture with the Camera button.');
    return;
  }
  if (run !== analysisRun) return;
  state.raw = raw;
  // Everything measured from the previous photo is now meaningless. Leaving
  // `seg` behind made runPortionEstimation reuse the old mask (it only
  // segments when seg is empty), and leaving `plate` behind let a plate from
  // the previous photo scale a picture that has none.
  state.seg = null;
  state.plate = null;
  state.portion = null;
  state.selectedId = null;
  state.userGrams = null;
  state.servingLabel = null;
  state.imageEncoded = false;
  drawPhoto();
  try {
    setSpinner('Getting ready…');
    await Promise.all([ensureWorker(), allFoodsReady]);
    setSpinner('Identifying food…');
    const { result } = await rpcImage({ type: 'recognize', image: rawToMsg(state.raw), whole: true });
    if (run !== analysisRun) return;
    state.candidates = mainFirst(result.top.filter((t) => foodById(t.id)));
    state.baseCandidates = (result.baseTop ?? result.top).filter((t) => foodById(t.id));
    state.isFood = result.isFood;
    $('nonfood-warning').hidden = result.isFood;
    renderCandidates();
    // One dish, from the whole photograph. Splitting the plate into separate
    // items is offered (btn-split-plate) rather than done automatically,
    // because measured over the benchmark it invents food that is not on the
    // plate — 16 phantom dishes across 20 photos — and does so *confidently*:
    // the invented ones score 0.26–0.99 against 0.40–1.00 for the real ones, so
    // no confidence threshold can tell them apart. Reading the whole frame is
    // the stable half of the pipeline and it is what the user sees first.
    if (state.candidates.length) {
      await selectFood(state.candidates[0].id);
    }
    setSpinner(null);
    // The main dish is on screen now; side dishes join it when found.
    await addSideDishes(run);
  } catch (err) {
    if (run !== analysisRun) return;
    setSpinner(null);
    showError(err.unavailable ? err.message : `Analysis failed: ${err.message}`, () => { pendingPhotoContext = pendingSave; startAnalysis(blob); });
    console.error(err);
  }
}

/**
 * Look for the main dish's usual sides (sambar with idli, fries with a burger)
 * and turn the result into a plate if any are there. Two passes, shown as
 * they finish: the four quadrants first, then smaller edge tiles for bowls the
 * quadrant lines cut in half. The numbers behind both are in
 * packages/plate-analyzer/src/companions.js and eval/results/VISION_BENCH.md.
 */
async function addSideDishes(run) {
  const mainId = state.selectedId;
  if (!GOES_WITH[mainId]) return;
  const status = $('sides-status');
  status.textContent = 'Checking for side dishes…';
  status.hidden = false;
  const args = {
    image: state.raw,
    mainId,
    classify: async (img) => (await rpcImage({ type: 'recognize', image: rawToMsg(img) })).result,
    foodById: (id) => engine.food(id),
  };
  // The user may have moved on: a new photo, another dish, or saved.
  const stillHere = () => run === analysisRun && state.selectedId === mainId;
  let meal = null; // the plate this function built, if any
  const add = (found) => {
    if (!found.length) return;
    const sides = found.map((c) => ({
      id: c.id, grams: c.grams, prob: c.prob, region: null, companion: true,
      candidates: [{ id: c.id, name: engine.food(c.id).name, prob: c.prob }],
    }));
    if (!meal) {
      if (state.meal) return; // the user split the plate themselves
      meal = {
        items: [{
          id: mainId, grams: currentGrams(), prob: state.candidates[0]?.prob ?? 1,
          candidates: state.candidates.slice(0, 5), region: null,
        }, ...sides],
      };
      state.meal = meal;
    } else {
      if (state.meal !== meal) return; // cleared or replaced since the first pass
      meal.items.push(...sides);
    }
    showMealCard();
  };
  try {
    const first = await findCompanions(args);
    if (!stillHere()) return;
    add(first);
    status.textContent = 'Looking closer at the edges of the plate…';
    const more = await findMissedCompanions({ ...args, found: first });
    if (!stillHere()) return;
    add(more);
  } catch (err) {
    console.warn('side-dish check failed; keeping the single dish', err);
  } finally {
    if (run === analysisRun) status.hidden = true;
  }
}

/** @param {string} text @param {(() => void)|null} [retry] offered as a button when trying again can help */
function showError(text, retry = null) {
  const node = $('nonfood-warning');
  fill(node, text, retry && el('button.wide', { onclick: retry }, 'Try again'));
  node.hidden = false;
  if (!state.candidates.length) $('photo-hint').hidden = true; // nothing to tap for yet
}

function resetResultUI() {
  fill($('candidates'));
  $('portion-card').hidden = true;
  $('nutrition-card').hidden = true;
  $('nonfood-warning').textContent = 'This does not look like food. Pick one of the guesses below, or search for it.';
  $('nonfood-warning').hidden = true;
  $('search-results').hidden = true;
  $('search-input').value = '';
  $('meal-card').hidden = true;
  $('correction').hidden = false;
  $('btn-whole-plate').disabled = false;
  $('btn-whole-plate').hidden = false;
  // Offered again for the new photo; hidden while there is no result to split.
  $('plate-offer').hidden = true;
  $('btn-split-plate').disabled = false;
  $('btn-save').disabled = false;
  $('photo-hint').hidden = false;
  state.meal = null;
  const octx = $('overlay-canvas').getContext('2d');
  octx.clearRect(0, 0, octx.canvas.width, octx.canvas.height);
}

function drawPhoto() {
  const { raw } = state;
  const canvas = $('photo-canvas');
  canvas.width = raw.width; canvas.height = raw.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(raw.data), raw.width, raw.height), 0, 0);
  const ov = $('overlay-canvas');
  ov.width = raw.width; ov.height = raw.height;
}

function renderCandidates() {
  // Guesses under 3% are noise, but always leave an alternative to tap.
  const shown = state.candidates.slice(0, 5).filter((c, i) => i < 2 || c.prob >= 0.03 || c.id === state.selectedId);
  fill($('candidates'), shown.map((c) => el('button', {
    class: `candidate${c.id === state.selectedId ? ' selected' : ''}`,
    'aria-pressed': c.id === state.selectedId,
    onclick: () => chooseMain(c.id),
  },
  el('b', null, foodById(c.id)?.name ?? c.name),
  el('span.pct', null, `${(c.prob * 100).toFixed(0)}%`),
  el('span.conf-track', null, el('span.conf-fill', { style: `width:${Math.min(100, c.prob * 100)}%` })))));
}

/** The user says which dish it is: price it, and look for the sides that dish comes with. */
async function chooseMain(id) {
  if (id === state.selectedId) return;
  const run = ++analysisRun;
  await selectFood(id);
  await addSideDishes(run);
}

async function selectFood(id, { point = null } = {}) {
  state.selectedId = id;
  state.servingLabel = null;
  renderCandidates();
  await runPortionEstimation(point);
  renderNutritionCard();
  // There is a result to split now, so offer it — unless the plate is already
  // split, in which case the card's own rescan button is the way back.
  $('plate-offer').hidden = !!state.meal;
}

async function runPortionEstimation(point) {
  const { raw } = state;
  const foodRec = foodById(state.selectedId);
  const prior = foodRec?.prior ?? {};
  try {
    // A tap says "this food, here", so it is worth segmenting. Without one the
    // portion is the food's typical serving and nothing is segmented at all.
    //
    // Scaling a portion by how much of the plate a mask covers was measured to
    // carry more noise than information: the mask swings up to 6.5x across
    // re-encodings of the identical photograph — changes no eye can see — and
    // the plate ellipse it is measured against moves with it. Bounding how far
    // that reading may move the answer, over the whole benchmark:
    //
    //   maxFactor   in band   mean err   mean spread   worst spread
    //   2.5 (was)     13/20      15.8%          8.1%          53.8%
    //   1.4           15/20      13.3%          7.2%          41.4%
    //   1.0 (none)    14/20      13.7%          2.1%          22.0%
    //
    // Four times steadier for one photo of accuracy, which is noise at n=20.
    // It also takes ~8 SAM prompts and the encode out of the common path, so
    // the answer arrives in about a second instead of ten.
    if (point) {
      if (!state.seg || point) {
        setSpinner(state.imageEncoded ? 'Refining portion…' : 'Measuring portion…');
        state.seg = await segmentAt(point);
        drawOverlay();
      }
      const estimator = new PortionEstimator({ plateDiameterCm: plateCm() });
      state.portion = estimator.estimate({
        areaPx: foodAreaPx(state.seg.mask, raw.width, raw.height, state.seg.areaPx),
        imageWidth: raw.width,
        imageHeight: raw.height,
        plate: state.plate,
        prior,
      });
    } else {
      state.portion = new PortionEstimator().estimate({
        areaPx: 0, imageWidth: raw.width, imageHeight: raw.height, prior,
      });
    }
  } catch (err) {
    console.warn('portion estimation failed, using serving prior', err);
    const s = prior.servingG ?? 250;
    state.portion = {
      grams: s, low: Math.round(s / 2), high: Math.round(s * 2), method: 'serving-prior', failed: err.message,
    };
  } finally {
    setSpinner(null);
  }
  renderPortion();
}

/** Outline whatever is under a tap. The worker needs the photo once, so the first tap sends it. */
async function segmentAt(point) {
  const first = !state.imageEncoded;
  const m = await rpcImage({
    type: 'segment',
    image: first ? rawToMsg(state.raw) : undefined,
    detectPlate: first,
    points: [point],
  });
  state.imageEncoded = true;
  // Only a run that actually looked for a plate may set it — and when one
  // did look, "no plate" is an answer, not a reason to keep the old one.
  if (first) state.plate = m.plate ?? null;
  return { mask: new Uint8Array(m.mask), areaPx: m.areaPx, bbox: m.bbox };
}

const plateCm = () => Number(localStorage.getItem('plateCm') ?? 26);

function drawOverlay() {
  const { raw, seg } = state;
  const viewImg = { data: new Uint8ClampedArray(raw.data), width: raw.width, height: raw.height };
  // The first dish colour, not a literal: a hard-coded green here disagreed
  // with the badge the plate list draws for the same region.
  const [dish] = REGION_COLORS;
  overlayMask(seg.mask, viewImg, dish, 0.14);
  outlineMask(seg.mask, viewImg, dish, Math.max(2, Math.round(raw.width / 320)));
  const octx = $('overlay-canvas').getContext('2d');
  octx.putImageData(new ImageData(viewImg.data, raw.width, raw.height), 0, 0);
  if (state.plate) {
    const p = state.plate;
    octx.strokeStyle = 'rgba(255,255,255,.85)';
    octx.setLineDash([10, 8]);
    octx.lineWidth = Math.max(2, raw.width / 300);
    octx.beginPath();
    octx.ellipse(p.cx, p.cy, p.rx, p.ry, 0, 0, Math.PI * 2);
    octx.stroke();
    octx.setLineDash([]);
  }
}

// Tap-to-refine; in whole-plate mode a tap ADDS the item under the finger.
$('overlay-canvas').addEventListener('click', async (e) => {
  if (!state.raw) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width * state.raw.width;
  const y = (e.clientY - rect.top) / rect.height * state.raw.height;
  if (state.meal) { await addMealItemAt(x, y); return; }
  setSpinner('Analyzing that spot…');
  try {
    const side = Math.round(Math.min(state.raw.width, state.raw.height) * 0.6);
    const region = crop(state.raw, Math.round(x - side / 2), Math.round(y - side / 2), side, side);
    const { result } = await rpcImage({ type: 'recognize', image: rawToMsg(region) });
    state.candidates = result.top.filter((t) => foodById(t.id));
    state.isFood = result.isFood;
    $('nonfood-warning').hidden = result.isFood;
    state.seg = null; // force re-segmentation from the tapped point
    renderCandidates();
    if (state.candidates.length) await selectFood(state.candidates[0].id, { point: { x, y } });
  } catch (err) {
    console.error(err);
    showError(`Could not read that spot: ${err.message}`);
  } finally {
    setSpinner(null);
  }
});

async function addMealItemAt(x, y) {
  setSpinner('Adding that item…');
  $('nonfood-warning').hidden = true;
  try {
    const region = await segmentAt({ x, y });
    if (!region.bbox) return;
    // Same crop the automatic pass uses, from the same helper — tapping a spot
    // should not name it differently from finding it.
    const cropped = regionCrop(state.raw, region.bbox);
    const { result } = await rpcImage({ type: 'recognize', image: rawToMsg(cropped) });
    const candidates = result.top.filter((t) => foodById(t.id));
    if (!candidates.length) return;
    const estimator = new PortionEstimator({ plateDiameterCm: plateCm() });
    const est = estimator.estimate({
      areaPx: foodAreaPx(region.mask, state.raw.width, state.raw.height, region.areaPx),
      imageWidth: state.raw.width, imageHeight: state.raw.height,
      plate: state.plate, prior: foodById(candidates[0].id).prior,
    });
    state.meal.items.push({ id: candidates[0].id, grams: est.grams, prob: candidates[0].prob, candidates, region });
    drawMealOverlay();
    renderMeal();
  } catch (err) {
    console.error(err);
    showError(`Could not add that dish: ${err.message}`);
  } finally {
    setSpinner(null);
  }
}

// Manual correction search over every food source
$('search-input').addEventListener('input', async (e) => {
  const q = e.target.value.trim();
  const box = $('search-results');
  if (q.length < 2) { box.hidden = true; return; }
  await dataReady;
  const hits = searchFoods(q, { limit: 12 });
  box.hidden = hits.length === 0;
  fill(box, hits.map((h) => el('button', {
    onclick: () => {
      box.hidden = true;
      $('search-input').value = '';
      $('nonfood-warning').hidden = true;
      if (state.meal) {
        const f = foodById(h.id);
        state.meal.items.push({
          id: h.id, grams: f.prior?.servingG ?? 100, prob: 1,
          candidates: [{ id: h.id, name: f.name, prob: 1 }], region: null,
        });
        drawMealOverlay();
        renderMeal();
        return;
      }
      state.candidates = [{ id: h.id, name: h.name, prob: 1, sources: { manual: true } }, ...state.candidates.filter((c) => c.id !== h.id)];
      selectFood(h.id);
    },
  }, h.name)));
});

// ---------------------------------------------------------------------------
// Portion + nutrition rendering
// ---------------------------------------------------------------------------
function currentGrams() { return state.userGrams ?? state.portion?.grams ?? 100; }

/** Food pixels that actually lie on the plate — bleed outside the rim is background. */
function foodAreaPx(mask, w, h, fallbackAreaPx) {
  if (state.plate && state.plate.confidence >= MIN_PLATE_CONFIDENCE && mask) {
    return maskAreaInsideEllipse(mask, w, h, state.plate);
  }
  return fallbackAreaPx;
}

function renderPortion() {
  const card = $('portion-card');
  card.hidden = false;
  const p = state.portion;
  const methodTag = $('portion-method');
  if (state.userGrams != null) {
    methodTag.textContent = 'manual';
    methodTag.className = 'tag';
    $('portion-note').textContent = 'Portion set manually.';
  } else if (p.method === 'plate-scale') {
    methodTag.textContent = `plate-scaled · ±${Math.round((p.high / p.grams - 1) * 100)}%`;
    methodTag.className = 'tag';
    $('portion-note').textContent = `Estimated from the detected plate (${plateCm()} cm) and food area ≈ ${p.areaCm2} cm². Adjust if needed.`;
  } else {
    methodTag.textContent = 'typical serving';
    methodTag.className = 'tag warn';
    $('portion-note').textContent = p.failed
      ? `Could not measure this one, so it is a typical serving. ${p.failed}`
      : 'This is a typical serving, not measured from the photo. Adjust it to what you had.';
  }
  const item = { id: state.selectedId, grams: currentGrams() };
  fill($('single-portion-control'), portionControl(item, foodById(state.selectedId), (_changed, unit) => {
    state.userGrams = item.grams;
    state.servingLabel = unit?.label ?? null;
    $('portion-method').textContent = 'manual';
    $('portion-method').className = 'tag';
    $('portion-note').textContent = 'Portion set manually.';
    renderNutritionCard();
  }, { gramsId: 'portion-grams' }));
}

const CARD_NODES = () => ({
  card: $('nutrition-card'), tag: $('confidence-tag'), kcal: $('kcal-value'),
  range: $('kcal-range'), macros: $('macro-bars'), micros: $('micro-table'),
  hero: $('kcal-hero'), title: $('nutrition-title'),
});

function renderNutritionCard() {
  if (state.meal) { renderMealNutrition(); return; }
  const id = state.selectedId;
  if (!id) return;
  const grams = currentGrams();
  const manual = state.userGrams != null;
  const p = state.portion ?? { grams, low: grams, high: grams };
  const r = engine.forFoodRange(foodById(id), manual ? { grams, low: grams, high: grams } : { grams: p.grams, low: p.low, high: p.high });
  if (!r) return;

  const conf = state.candidates.find((c) => c.id === id)?.prob ?? 1;
  const level = confidenceLevel(conf);
  const kcal = r.nutrients.kcal;
  $('save-kcal').textContent = kcal ? fmt.energy(kcal.value) : '';
  const nodes = CARD_NODES();
  nodes.title.textContent = 'Nutrition';
  fillNutritionCard(nodes, r.nutrients, {
    kcalRange: kcal && !manual && kcal.low !== kcal.high ? `(${fmt.kcal(kcal.low)}–${fmt.kcal(kcal.high)})` : '',
    confText: state.candidates[0]?.sources?.manual ? 'your choice' : `${level} dish match · ${(conf * 100).toFixed(0)}%`,
    confWarn: confidenceNeedsReview(conf),
  });
}

// ---------------------------------------------------------------------------
// Whole-plate mode
// ---------------------------------------------------------------------------
$('btn-whole-plate').onclick = () => analyzeWholePlate();
// Same action from the single-dish view, where the plate card is not on screen
// yet and the button inside it cannot be reached.
$('btn-split-plate').onclick = () => analyzeWholePlate();
$('btn-add-dish').onclick = () => openAddDish((id) => {
  const f = foodById(id);
  state.meal.items.push({
    id, grams: f.prior?.servingG ?? 100, prob: 1,
    candidates: [{ id, name: f.name, prob: 1 }], region: null,
  });
  drawMealOverlay();
  renderMeal();
});

async function analyzeWholePlate({ auto = false } = {}) {
  if (!state.raw) return;
  const btn = $('btn-whole-plate');
  btn.disabled = true;
  try {
    setSpinner('Getting ready…');
    await Promise.all([ensureWorker(), allFoodsReady]);
    setSpinner('Scanning the whole plate…');
    const detectPlate = !state.imageEncoded;
    const m = await rpcImage({
      type: 'segment-auto',
      image: detectPlate ? rawToMsg(state.raw) : undefined,
      detectPlate,
      plate: state.plate,
      width: state.raw.width,
      height: state.raw.height,
    });
    state.imageEncoded = true;
    if (detectPlate) state.plate = m.plate ?? null;

    const items = await buildPlate({
      image: state.raw,
      regions: m.regions.map((r) => ({ ...r, mask: new Uint8Array(r.mask) })),
      dominant: m.dominant ? { ...m.dominant, mask: new Uint8Array(m.dominant.mask) } : null,
      imageTop: state.baseCandidates,
      plate: state.plate,
      classify: async (img) => (await rpcImage({ type: 'recognize', image: rawToMsg(img) })).result,
      foodById: (id) => engine.food(id),
      estimator: new PortionEstimator({ plateDiameterCm: plateCm() }),
      onProgress: (done, total) => setSpinner(`Identifying item ${Math.min(done + 1, total)} of ${total}…`),
    });
    if (!items.length) {
      btn.disabled = false;
      if (auto) {
        if (state.candidates.length) await selectFood(state.candidates[0].id);
      } else {
        showError('Couldn’t isolate separate items — tap each food in the photo instead.');
      }
      return;
    }
    const before = state.meal;
    state.meal = { items };
    if (before) {
      toast(`Scanned again: ${items.length} item${items.length > 1 ? 's' : ''}`, {
        ms: 8000,
        action: 'Undo',
        onAction: () => { state.meal = before; showMealCard(); },
      });
    }
    // The rescan button now lives inside the plate card as a secondary action,
    // so it stays available: a bad scan is exactly when you want to retry.
    btn.disabled = false;
    showMealCard();
  } catch (err) {
    console.error(err);
    btn.disabled = false;
    if (auto) {
      if (state.candidates.length) await selectFood(state.candidates[0].id).catch(() => {});
    } else {
      showError(`Whole-plate analysis failed: ${err.message}`);
    }
  } finally {
    setSpinner(null);
  }
}

/** Swap the single-dish view for the plate card showing state.meal. */
function showMealCard() {
  fill($('candidates'));
  $('portion-card').hidden = true;
  $('nonfood-warning').hidden = true;
  // The plate is split; the offer to split it has nothing left to do. The
  // rescan button inside the plate card takes over from here.
  $('plate-offer').hidden = true;
  // Every dish name is now its own "change this" button, so the free-text
  // correction box below the list has nothing left to correct.
  $('correction').hidden = true;
  drawMealOverlay();
  renderMeal();
}

function drawMealOverlay() {
  const { raw, meal } = state;
  const viewImg = { data: new Uint8ClampedArray(raw.data), width: raw.width, height: raw.height };
  // Tint faintly, then outline: the point of the overlay is to show what was
  // measured, and a heavy fill hides the very food the user is checking.
  meal.items.forEach((it, i) => {
    if (!it.region) return;
    overlayMask(it.region.mask, viewImg, REGION_COLORS[i % REGION_COLORS.length], 0.14);
  });
  const stroke = Math.max(2, Math.round(raw.width / 320));
  meal.items.forEach((it, i) => {
    if (it.region) outlineMask(it.region.mask, viewImg, REGION_COLORS[i % REGION_COLORS.length], stroke);
  });
  const octx = $('overlay-canvas').getContext('2d');
  octx.putImageData(new ImageData(viewImg.data, raw.width, raw.height), 0, 0);
  const fontPx = Math.max(16, Math.round(raw.width / 40));
  octx.font = `800 ${fontPx}px system-ui`;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  meal.items.forEach((it, i) => {
    if (!it.region?.bbox) return;
    const b = it.region.bbox;
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const [r, g, bl] = REGION_COLORS[i % REGION_COLORS.length];
    octx.beginPath();
    octx.arc(cx, cy, fontPx * 0.85, 0, Math.PI * 2);
    octx.fillStyle = `rgb(${r},${g},${bl})`;
    octx.fill();
    octx.fillStyle = '#fff';
    octx.fillText(String(i + 1), cx, cy + 1);
  });
}

function renderMeal() {
  const meal = state.meal;
  $('meal-card').hidden = false;
  $('meal-count').textContent = `${meal.items.length} item${meal.items.length > 1 ? 's' : ''}`;
  renderPlate($('meal-items'), meal, {
    onChanged: ({ rerender = false } = {}) => {
      if (!meal.items.length) { resetResultUI(); drawPhoto(); return; }
      drawMealOverlay();
      if (rerender) renderMeal(); else renderMealNutrition();
    },
    reestimate: (it) => reestimateItem(it),
  });
  renderMealNutrition();
}

/** Grams for a dish the user just renamed: re-measure its mask under the new food's priors. */
function reestimateItem(it) {
  const food = foodById(it.id);
  if (!it.region) return food?.prior?.servingG ?? 100;
  return new PortionEstimator({ plateDiameterCm: plateCm() }).estimate({
    areaPx: foodAreaPx(it.region.mask, state.raw.width, state.raw.height, it.region.areaPx),
    imageWidth: state.raw.width,
    imageHeight: state.raw.height,
    plate: state.plate,
    prior: food.prior,
    dishCount: state.meal?.items.length ?? 1,
  }).grams;
}

const itemKcal = (it) => fmt.energy((foodById(it.id).per100g.kcal ?? 0) * it.grams / 100);

function renderMealNutrition() {
  const meal = state.meal;
  if (!meal?.items.length) return;
  const totals = engine.aggregate(meal.items.map((it) => ({ id: it.id, grams: it.grams })), foodById);
  const v = (k) => totals.nutrients[k]?.value ?? 0;

  // The summary carries the number people came for, above the detail. It
  // updates on every portion tap, so it has to be cheap to redraw.
  $('plate-kcal').textContent = fmt.kcal(v('kcal'));
  $('save-kcal').textContent = fmt.energy(v('kcal'));
  document.querySelector('.plate-kcal-unit').textContent = EU();
  $('meal-count').textContent = `${meal.items.length} item${meal.items.length > 1 ? 's' : ''}`;
  const macros = [['Protein', 'protein'], ['Carbs', 'carbs'], ['Fat', 'fat']];
  fill($('plate-macros'), macros.map(([label, key]) => el('span.plate-macro', { style: `--macro: ${MACRO_COLORS[key]}` },
    el('b', null, `${fmt.g(v(key))} g`), el('span', null, label))));

  const nodes = CARD_NODES();
  nodes.title.textContent = 'Full breakdown';
  fillNutritionCard(nodes, totals.nutrients, { hero: false, confText: 'every nutrient on this plate' });
}

// ---------------------------------------------------------------------------
// Save the photo analysis into the diary
// ---------------------------------------------------------------------------
$('btn-save').onclick = () => savePhoto().catch((err) => {
  console.error(err);
  $('btn-save').disabled = false;
  toast(`Could not save: ${err.message}`, { ms: 6000 });
});

async function savePhoto() {
  // A side-dish check still in flight must not swap the card after this.
  analysisRun++;
  $('btn-save').disabled = true; // a second tap would log it all again
  const ids = [];
  const thumb = await makeThumb(state.raw);
  const slot = $('save-slot').value;
  const date = state.saveDate ?? diaryDate();
  if (state.meal) {
    // Each detected dish becomes its own diary line: that is what makes them
    // individually editable, swappable and deletable afterwards.
    for (const [i, it] of state.meal.items.entries()) {
      const f = foodById(it.id);
      const r = nutrientsFor(f, it.grams);
      ids.push(await saveMeal(makeEntry({
        foodId: it.id, foodName: f.name, brand: f.brand, date, slot,
        servingLabel: 'estimated portion', servingGrams: it.grams, servings: 1,
        nutrients: r.nutrients, source: 'photo', thumb: i === 0 ? thumb : null, ts: Date.now() + i,
      })));
    }
  } else {
    const id = state.selectedId;
    const grams = currentGrams();
    const f = foodById(id);
    const r = nutrientsFor(f, grams);
    ids.push(await saveMeal(makeEntry({
      foodId: id, foodName: f.name, brand: f.brand, date, slot,
      servingLabel: state.servingLabel ?? (state.portion?.method === 'plate-scale' ? 'measured portion' : 'estimated portion'), servingGrams: grams, servings: 1,
      nutrients: r.nutrients, source: 'photo', thumb, ts: Date.now(),
    })));
  }
  const what = state.meal ? `${ids.length} items` : foodById(state.selectedId).name;
  discardAnalysis();
  setDiaryDate(date);
  emit('diary', { date });
  await goTo('diary', { history: 'replace' });
  toast(`${what} added to ${mealWord(slot)}`, {
    ms: 6000,
    action: 'Undo',
    onAction: async () => { await deleteMeals(ids); emit('diary', { date }); },
  });
}

function makeThumb(raw) {
  const c = document.createElement('canvas');
  const s = 320 / Math.max(raw.width, raw.height);
  c.width = Math.round(raw.width * s); c.height = Math.round(raw.height * s);
  const full = document.createElement('canvas');
  full.width = raw.width; full.height = raw.height;
  full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(raw.data), raw.width, raw.height), 0, 0);
  c.getContext('2d').drawImage(full, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.8));
}

/** Recent photo entries on the capture screen. */
async function renderRecent() {
  const meals = (await listMeals(30)).filter((m) => m.thumb).slice(0, 6);
  $('recent').hidden = meals.length === 0;
  fill($('recent-list'), meals.map((m) => {
    const img = el('img', { alt: m.foodName });
    if (m.thumb) {
      const url = URL.createObjectURL(m.thumb);
      img.src = url;
      // Revoke as soon as the bitmap is decoded: this list re-renders on every
      // save and delete, and each un-revoked URL pins its blob for the session.
      img.onload = () => URL.revokeObjectURL(url);
    }
    return el('button.recent-card', {
      onclick: () => goTo('diary', { history: 'replace' }),
    }, img, el('div.meta', null, el('b', null, m.foodName), el('span.muted', null, `${fmt.energy(m.kcal)} · ${Math.round(m.grams)} g`)));
  }));
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
$('setting-plate').value = String(plateCm());
$('setting-plate').onchange = (e) => { localStorage.setItem('plateCm', e.target.value); };
$('setting-theme').value = themePref();
$('setting-theme').onchange = (e) => { localStorage.setItem('theme', e.target.value); applyTheme(); };

for (const [v, label] of ACTIVITY) $('p-activity').append(el('option', { value: v }, label));
for (const [v, label] of RATE) $('p-rate').append(el('option', { value: v }, label));

const PROFILE_FIELDS = ['p-sex', 'p-age', 'p-height', 'p-weight', 'p-start-weight', 'p-goal-weight',
  'p-activity', 'p-rate', 'p-custom', 'p-water', 'p-steps', 'p-credit',
  'p-carbs', 'p-protein', 'p-fat', 'p-carbs-g', 'p-protein-g', 'p-fat-g'];

/** Settings labels name their unit; keep them in step with the unit settings. */
function refreshUnitLabels() {
  const setLabel = (id, text) => {
    const label = document.querySelector(`label[for="${id}"]`);
    const node = label && [...label.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (node) node.textContent = `${text} `;
  };
  setLabel('p-height', `Height (${HU()})`);
  setLabel('p-weight', `Weight (${WU()})`);
  setLabel('p-start-weight', `Starting weight (${WU()})`);
  setLabel('p-goal-weight', `Goal weight (${WU()})`);
  setLabel('p-custom', `Calorie override (${EU()})`);
  // Bounds follow the unit, or a valid pound or kJ figure would be refused.
  const w = WU() === 'lb' ? ['60', '660'] : ['30', '300'];
  for (const id of ['p-weight', 'p-start-weight', 'p-goal-weight']) { $(id).min = w[0]; $(id).max = w[1]; }
  [$('p-height').min, $('p-height').max] = HU() === 'in' ? ['47', '91'] : ['120', '230'];
  [$('p-custom').min, $('p-custom').max, $('p-custom').step] = EU() === 'kJ' ? ['4000', '25000', '50'] : ['1000', '6000', '10'];
  for (const opt of $('save-slot').options) opt.textContent = mealName(opt.value);
}

const round1 = (v) => Math.round(v * 10) / 10;

function loadProfileForm() {
  const p = getProfile();
  refreshUnitLabels();
  $('u-weight').value = p.units.weight;
  $('u-height').value = p.units.height;
  $('u-energy').value = p.units.energy;
  $('p-netcarbs').checked = !!p.netCarbs;
  $('p-sex').value = p.sex;
  $('p-age').value = p.age;
  $('p-height').value = HU() === 'in' ? round1(toHeightUnit(p.heightCm)) : Math.round(p.heightCm);
  $('p-weight').value = round1(toWeightUnit(p.weightKg));
  $('p-start-weight').value = p.startWeightKg != null ? round1(toWeightUnit(p.startWeightKg)) : '';
  $('p-goal-weight').value = p.goalWeightKg != null ? round1(toWeightUnit(p.goalWeightKg)) : '';
  $('p-activity').value = String(p.activity);
  $('p-rate').value = String(p.rateKgWeek);
  $('p-custom').value = p.customKcal != null ? Math.round(toEnergyUnit(p.customKcal)) : '';
  for (const slot of ['breakfast', 'lunch', 'dinner', 'snacks']) {
    $(`m-name-${slot}`).value = p.mealNames[slot] ?? '';
    $(`m-pct-${slot}`).value = p.mealPct[slot] ?? '';
  }
  renderMealSummary();
  loadNutrientGoalFields();
  loadWeekdayGoalFields();
  $('p-water').value = p.waterGoal;
  $('p-steps').value = p.stepGoal;
  $('p-credit').checked = p.creditExercise;
  $('p-carbs').value = p.macroPct.carbs;
  $('p-protein').value = p.macroPct.protein;
  $('p-fat').value = p.macroPct.fat;
  const goal = dailyGoal(p);
  $('p-carbs-g').value = p.macroG.carbs ?? goal.macros.carbs;
  $('p-protein-g').value = p.macroG.protein ?? goal.macros.protein;
  $('p-fat-g').value = p.macroG.fat ?? goal.macros.fat;
  setMacroMode(p.macroMode, { save: false });
  renderGoalSummary();
}

function setMacroMode(mode, { save = true } = {}) {
  $('macro-percent-fields').hidden = mode !== 'percent';
  $('macro-gram-fields').hidden = mode !== 'grams';
  $('p-mode-percent').classList.toggle('active', mode === 'percent');
  $('p-mode-grams').classList.toggle('active', mode === 'grams');
  if (save) { setProfile({ macroMode: mode }); renderGoalSummary(); emit('profile'); }
}
$('p-mode-percent').onclick = () => setMacroMode('percent');
$('p-mode-grams').onclick = () => setMacroMode('grams');

function renderGoalSummary() {
  const p = getProfile();
  const g = dailyGoal(p);
  const notes = [];
  if (g.floored) notes.push(`raised to the ${fmt.energy(1200)} minimum`);
  if (p.macroMode === 'percent' && macroPctSum(p) !== 100) notes.push('macro percentages must add up to 100');
  if (p.macroMode === 'grams') {
    const implied = macroKcal(g.macros);
    if (Math.abs(implied - g.kcal) > 50) notes.push(`these grams are ${fmt.energy(implied)}, not ${fmt.energy(g.kcal)}`);
  }
  fill($('goal-summary'),
    el('span', null, `Maintenance ≈ ${fmt.energy(g.tdee)} · daily goal `),
    el('b', null, fmt.kcal(g.kcal)),
    el('span', null, ` ${EU()} (${g.source === 'custom' ? 'manual override' : 'computed'}) · targets C ${g.macros.carbs} g / P ${g.macros.protein} g / F ${g.macros.fat} g`),
    notes.length ? el('span.warn-text', null, ` — ${notes.join(' · ')}`) : null);
}

function saveProfileForm() {
  localStorage.setItem('profileSet', '1');
  const num = (id) => (($(id).value ?? '') === '' ? null : Number($(id).value));
  // Typed in the shown units; stored metric and in kcal.
  const kg = (id) => (num(id) == null ? null : Math.round(fromWeightUnit(num(id)) * 100) / 100);
  setProfile({
    sex: $('p-sex').value,
    age: num('p-age') ?? 30,
    heightCm: num('p-height') == null ? 170 : Math.round(fromHeightUnit(num('p-height')) * 10) / 10,
    weightKg: kg('p-weight') ?? 70,
    startWeightKg: kg('p-start-weight'),
    goalWeightKg: kg('p-goal-weight'),
    activity: Number($('p-activity').value),
    rateKgWeek: Number($('p-rate').value),
    customKcal: num('p-custom') == null ? null : Math.round(fromEnergyUnit(num('p-custom'))),
    waterGoal: Math.max(1, num('p-water') ?? 8),
    stepGoal: Math.max(1000, num('p-steps') ?? 10000),
    creditExercise: $('p-credit').checked,
    macroPct: { carbs: num('p-carbs') ?? 50, protein: num('p-protein') ?? 20, fat: num('p-fat') ?? 30 },
    macroG: { carbs: num('p-carbs-g'), protein: num('p-protein-g'), fat: num('p-fat-g') },
  });
  renderGoalSummary();
  emit('profile');
}
for (const id of PROFILE_FIELDS) $(id).addEventListener('change', saveProfileForm);

// Units: changing one re-reads every field in the new unit.
for (const [id, key] of [['u-weight', 'weight'], ['u-height', 'height'], ['u-energy', 'energy']]) {
  $(id).addEventListener('change', (e) => {
    const p = getProfile();
    setProfile({ units: { ...p.units, [key]: e.target.value } });
    loadProfileForm();
    emit('profile');
    emit('diary');
  });
}
$('p-netcarbs').addEventListener('change', (e) => { setProfile({ netCarbs: e.target.checked }); emit('profile'); });

// Meals: names and shares of the day's calories.
const SLOT_IDS = ['breakfast', 'lunch', 'dinner', 'snacks'];
function renderMealSummary() {
  const p = getProfile();
  const pcts = SLOT_IDS.map((s) => Number(p.mealPct[s]) || 0);
  const sum = pcts.reduce((a, b) => a + b, 0);
  const goals = mealGoals(dailyGoal(p).kcal, p);
  $('meal-summary').textContent = !goals ? 'No meal goals set.'
    : `${SLOT_IDS.filter((s) => goals[s]).map((s) => `${mealName(s)} ${fmt.energy(goals[s])}`).join(' · ')}`
      + (sum !== 100 ? ` — shares add up to ${sum}%, not 100%` : '');
}
for (const slot of SLOT_IDS) {
  $(`m-name-${slot}`).addEventListener('change', () => {
    const p = getProfile();
    setProfile({ mealNames: { ...p.mealNames, [slot]: $(`m-name-${slot}`).value.trim() } });
    refreshUnitLabels();
    renderMealSummary();
    emit('profile');
  });
  $(`m-pct-${slot}`).addEventListener('change', () => {
    const p = getProfile();
    const v = Number($(`m-pct-${slot}`).value);
    const mealPct = { ...p.mealPct };
    if (v > 0) mealPct[slot] = Math.min(100, v); else delete mealPct[slot];
    setProfile({ mealPct });
    renderMealSummary();
    emit('profile');
  });
}

// Goals by weekday, Monday first, typed in the shown energy unit.
const WEEKDAYS = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
function loadWeekdayGoalFields() {
  const p = getProfile();
  fill($('weekday-goal-fields'), WEEKDAYS.map(([dow, name]) => el('label', { for: `w-kcal-${dow}` }, `${name} (${EU()}) `,
    el('input', {
      id: `w-kcal-${dow}`, type: 'number', min: '0', step: EU() === 'kJ' ? '50' : '10', inputmode: 'numeric', placeholder: 'same',
      value: p.weekdayKcal[dow] > 0 ? String(Math.round(toEnergyUnit(p.weekdayKcal[dow]))) : '',
      onchange: (e) => {
        const cur = getProfile();
        const v = fromEnergyUnit(Number(e.target.value));
        const weekdayKcal = { ...cur.weekdayKcal };
        if (v > 0) weekdayKcal[dow] = Math.round(v); else delete weekdayKcal[dow];
        setProfile({ weekdayKcal });
        emit('profile');
      },
    }))));
}

// Nutrient goals: every tracked nutrient except the four set above.
const NUTRIENT_GOAL_KEYS = ['fiber', 'sugars', 'satFat', 'sodium', 'cholesterol', 'potassium', 'calcium', 'iron', 'vitC', 'vitD'];
function loadNutrientGoalFields() {
  const host = $('nutrient-goal-fields');
  const meta = nutrientMeta();
  if (!Object.keys(meta).length) return; // data not loaded yet; the Settings renderer calls again
  const p = getProfile();
  fill(host, NUTRIENT_GOAL_KEYS.filter((k) => meta[k]).map((k) => {
    const m = meta[k];
    const input = el('input', {
      id: `n-goal-${k}`, type: 'number', min: '0', step: 'any', inputmode: 'decimal',
      placeholder: m.rdi != null ? String(m.rdi) : '—', value: p.nutrientGoals[k] ?? '',
      onchange: (e) => {
        const cur = getProfile();
        const v = Number(e.target.value);
        const nutrientGoals = { ...cur.nutrientGoals };
        if (v > 0) nutrientGoals[k] = v; else delete nutrientGoals[k];
        setProfile({ nutrientGoals });
        emit('profile');
      },
    });
    return el('label', { for: `n-goal-${k}` }, `${m.name} (${m.unit}) `, input);
  }));
}
loadProfileForm();

async function refreshStorageStatus() {
  try {
    const [{ usage = 0, quota = 0 }, persisted] = await Promise.all([
      navigator.storage.estimate(),
      navigator.storage.persisted?.() ?? Promise.resolve(false),
    ]);
    const quotaText = quota ? `${(quota / 1e9).toFixed(1)} GB available` : 'browser-managed storage';
    $('storage-status').textContent = `Using ${(usage / 1e6).toFixed(0)} MB of ${quotaText}. ${persisted ? 'Protected from automatic cleanup.' : 'The browser may clear it under storage pressure.'}`;
  } catch { $('storage-status').textContent = 'Storage status is unavailable in this browser.'; }
}

function downloadFile(contents, type, filename) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Diary CSV — a readable report, not a restorable backup. */
async function exportDiary() {
  await dataReady;
  const entries = (await listMeals(20000)).map(normalizeEntry);
  if (!entries.length) { toast('Nothing logged yet'); return; }
  downloadFile(toCSV(entries, engine.db.nutrients), 'text/csv', `nutrilens-diary-${dateKey()}.csv`);
  toast(`${entries.length} entries exported`);
}
$('btn-export').onclick = exportDiary;
$('more-export').onclick = exportDiary;

const BACKUP_PREFS = ['profileSet', 'theme', 'plateCm', 'profile', 'fasting', 'routines'];
$('btn-backup').onclick = async () => {
  try {
    const preferences = Object.fromEntries(BACKUP_PREFS.map((key) => [key, localStorage.getItem(key)]));
    const backup = await exportBackup(preferences);
    downloadFile(JSON.stringify(backup), 'application/json', `nutrilens-backup-${dateKey()}.json`);
    toast('Full backup exported');
  } catch (err) { toast(`Backup failed: ${err.message}`, { ms: 5000 }); }
};
$('btn-restore').onclick = () => $('restore-file').click();
$('restore-file').onchange = async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  let text;
  try { text = await file.text(); } catch { toast('Could not read that backup'); return; }
  openSheet({
    title: 'Replace all local data?',
    body: el('div.stack', null,
      el('p', null, 'Restoring replaces this device’s diary, foods, measurements, cached products and supported preferences.'),
      el('p.warning', null, 'Export a current backup first if you may need it.'),
      el('button.danger.wide', {
        onclick: async () => {
          try {
            const backup = await restoreBackup(text);
            for (const key of BACKUP_PREFS) {
              const value = backup.preferences[key];
              if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value);
            }
            closeSheet({ all: true });
            location.reload();
          } catch (err) { toast(`Restore failed: ${err.message}`, { ms: 6000 }); }
        },
      }, 'Replace and restore'),
      el('button.wide', { onclick: () => closeSheet() }, 'Cancel')),
  });
};


/** Resolves once the app itself opens offline, finishing an install a weak network cut short. */
async function appSaved() {
  if (import.meta.env.DEV) return; // the dev server has no service worker
  const reg = await registerApp();
  const sw = reg?.installing ?? reg?.waiting;
  if (sw && !reg.active) {
    await new Promise((done) => sw.addEventListener('statechange', () => {
      if (sw.state === 'activated' || sw.state === 'redundant') done();
    }));
  }
  if (!reg?.active) throw new Error('the app itself could not be saved');
}

/**
 * Save the app and all model files into Cache Storage, directly from the page;
 * rejects if any of them could not be kept. Deliberately NOT delegated to the
 * service worker: SWs are terminated by the browser mid-download on ~100 MB
 * files, and page-side caching also works on the very first visit before the
 * SW controls the page.
 */
let prefetchRun = null;
function swPrefetch(onProgress) {
  prefetchRun ??= (async () => {
    const files = Object.values(MODELS);
    try {
      await appSaved();
      for (const [i, url] of files.entries()) {
        await saveModel(url, (loaded, total) => {
          onProgress?.((i + (total ? loaded / total : 0)) / files.length);
        });
        onProgress?.((i + 1) / files.length);
      }
    } finally {
      prefetchRun = null;
    }
  })();
  return prefetchRun;
}

/**
 * The barcode table is small next to the models (~4 MB against ~90 MB), so it
 * is fetched in the background on the first online visit rather than behind a
 * button: the first scan should work even if that scan happens offline.
 */
async function refreshBarcodeDbStatus() {
  const out = $('barcode-db-status');
  try {
    const index = await openBarcodeDb();
    out.textContent = index
      ? `Barcodes: ${index.count.toLocaleString()} packaged products stored on this device (Open Food Facts, ${index.meta.built}).`
      : 'Barcodes: no offline table in this build.';
  } catch (err) {
    out.textContent = navigator.onLine
      ? `Barcodes: offline table failed to load (${err.message}).`
      : 'Barcodes: the offline table downloads the next time you are online.';
  }
}
const saveBarcodes = () => {
  if (!navigator.onLine) return;
  warmBarcodeDb().catch(() => {});
  replaceRetiredModels().catch(() => {}); // the next visit tries again
};
allFoodsReady.then(() => (globalThis.requestIdleCallback ?? setTimeout)(saveBarcodes));
// An update has just taken over, and may have brought a new table.
navigator.serviceWorker?.addEventListener('controllerchange', saveBarcodes);
// Whatever the first visit could not download gets another chance.
addEventListener('online', () => { registerApp()?.catch(() => {}); saveBarcodes(); });

/** Say so when photo analysis already works offline, instead of offering a download. */
async function refreshPrefetchButton() {
  const btn = $('btn-prefetch');
  if (prefetchRun) return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const ready = !!reg?.active && await modelsSaved(Object.values(MODELS));
    btn.disabled = ready;
    btn.textContent = ready ? 'Available offline' : 'Download all models';
  } catch { /* Cache Storage unavailable: leave the button as it is */ }
}

$('btn-prefetch').onclick = async () => {
  const prog = $('prefetch-progress');
  prog.hidden = false;
  $('btn-prefetch').disabled = true;
  $('btn-prefetch').textContent = 'Downloading models…';
  try {
    await navigator.storage.persist?.().catch(() => false);
    await swPrefetch((p) => { prog.value = p; });
    $('btn-prefetch').textContent = 'Available offline';
  } catch (err) {
    $('btn-prefetch').textContent = `Failed: ${err.message} — retry`;
    $('btn-prefetch').disabled = false;
  }
  refreshStorageStatus();
};

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
const RENDERERS = {
  diary: renderToday,
  nutrition: renderNutrition,
  progress: renderProgress,
  myfoods: renderMyFoods,
  home: renderRecent,
  settings: () => { loadProfileForm(); refreshStorageStatus(); refreshBarcodeDbStatus(); refreshPrefetchButton(); },
};

/** Start the models while the photo is being taken, if they are on this device already. */
async function warmUp() {
  if (await checkPhotosReady()) ensureWorker().catch(() => {});
}

/** Is the recognition model on this device? Kept as a plain flag because a camera
 *  or file picker has to open within the tap that asked for it. */
let photosReady = false;
async function checkPhotosReady() {
  photosReady = await modelsSaved([MODELS.recognizer]).catch(() => false);
  $('first-photo-note').hidden = photosReady;
  return photosReady;
}
checkPhotosReady();

async function goTo(name, { history: historyMode = 'push' } = {}) {
  if (name === 'home' || name === 'camera') warmUp();
  if (name !== 'barcode') closeBarcodeScanner();
  if (name !== 'camera') closeCamera();
  show(name, { history: historyMode });
  $('btn-resume-analysis').hidden = !state.raw || name === 'analyze';
  await dataReady.catch(() => {});
  await RENDERERS[name]?.();
}

for (const btn of document.querySelectorAll('.tab-btn')) {
  // Leaving the diary adds a step back to it; moving between the others does not,
  // so Android's Back button returns to the diary instead of leaving the app.
  btn.onclick = () => goTo(btn.dataset.view, { history: view() === 'diary' && btn.dataset.view !== 'diary' ? 'push' : 'replace' });
}
initTodayActions({
  navigate: goTo,
  startPhoto: beginPhotoFlow,
  startSettings: () => goTo('settings'),
  // Straight to the camera or the gallery, once there is no download to explain first.
  takePhoto: (context) => { if (photosReady) { pendingPhotoContext = context; openCamera(); } else beginPhotoFlow(context); },
  choosePhoto: (context) => { if (photosReady) { pendingPhotoContext = context; $('file-input').click(); } else beginPhotoFlow(context); },
  startBarcode: openBarcodeScanner,
});

$('btn-add').onclick = () => openAddMenu();
$('btn-settings').onclick = () => goTo('settings');
$('btn-back').onclick = () => { discardAnalysis(); goTo('home', { history: 'replace' }); };
$('btn-resume-analysis').onclick = () => goTo('analyze');

$('more-myfoods').onclick = () => goTo('myfoods');
$('more-photo').onclick = () => beginPhotoFlow({ date: diaryDate(), slot: suggestSlot() });
$('more-barcode').onclick = () => openBarcodeScanner({ date: diaryDate(), slot: suggestSlot() });
$('more-exercise').onclick = () => openExerciseSheet({ date: diaryDate() });
$('more-weight').onclick = () => openWeightSheet();
$('more-settings').onclick = () => goTo('settings');

initBarcodeView(() => ({ date: diaryDate(), slot: suggestSlot() }), goTo);

addEventListener('popstate', (event) => {
  const targetDepth = event.state?.sheetDepth ?? 0;
  if (restoreSheetDepth(targetDepth)) return;
  const target = event.state?.view;
  if (target) goTo(target, { history: 'none' });
});

// Keep the diary date honest across midnight and long-lived tabs.
on('diary', () => { if (view() === 'home') renderRecent(); });

/** There is a diary to lose now, so ask the browser not to clear it when space runs low. */
let persistAsked = false;
on('diary', async () => {
  if (persistAsked) return;
  persistAsked = true;
  try {
    if ((await listMeals(1)).length && !await navigator.storage.persisted()) await navigator.storage.persist();
  } catch { /* not offered by this browser */ }
});
addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (diaryDate() < dateKey()) { setDiaryDate(dateKey()); if (view() === 'diary') renderToday(); }
});

// First paint: the diary, because that is what a food tracker is for. Models are
// loaded only when analysis starts or the user explicitly downloads them.
goTo('diary', { history: 'replace' });

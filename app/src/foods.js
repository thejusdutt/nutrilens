/**
 * One food lookup for the whole app, over seven sources:
 *
 *   USDA database   plain ids, e.g. "pizza"      — the dishes the camera can name
 *   USDA table      "usda:<fdcId>"               — every other USDA food and ingredient
 *   Plate foods     "cam:<slug>"                 — toast, water, butter: the everyday things the camera
 *                                                 finds, a USDA record under a plain name and amount
 *   Food library    "lib:<slug>"                 — the wider offline dish library
 *   My Foods        "my:<n>"                     — user-created, from a label
 *   Products        "off:<barcode>"              — scanned, cached forever
 *   Saved meals     "meal:<n>" / "recipe:<n>"    — groups of the above
 *
 * Callers never branch on source: `food(id)`, `search(q)`, `servingsFor(food)`
 * and `nutrients(food, grams)` behave the same whatever produced the record.
 * Nutrient scaling always goes through the nutrition engine so a scanned yoghurt
 * and a USDA yoghurt are computed by identical code.
 *
 * The library is the breadth the USDA set cannot give: ~1700 dishes computed at
 * build time and shipped as static JSON, so the app stays entirely offline. Its
 * vitamins and minerals come from an ingredient recipe over USDA rows (see
 * tools/build-library-micros.mjs), so it is labelled an estimate, USDA foods win
 * a name clash, and the library never shadows a measured food.
 */
import { perServing } from '@nutrilens/diary';
import { singular, visibleLibrary } from '@nutrilens/nutrition-engine';
import { readUsdaTable, scoreName, SYNONYMS } from './usda-table.js';
import { orderServings, parseQuantity } from './quantity.js';
import {
  listCustomFoods, listProducts, listSavedMeals, saveCustomFood, deleteCustomFood,
  saveSavedMeal, deleteSavedMeal, putProduct, getProduct,
} from './db.js';

let engine = null;
const custom = new Map();   // "my:<n>"      → food
const products = new Map(); // "off:<code>"  → food
const saved = new Map();     // "meal:<n>" | "recipe:<n>" → saved meal
const library = new Map();   // "lib:<slug>" → food
/** Search index over the library: one entry per food, tokens precomputed. */
let libIndex = [];
let usdaTable = { get: () => null, index: [] };
const plateFoods = new Map(); // "cam:<slug>" → { name, of, grams, unit, each }

export const customId = (id) => `my:${id}`;
export const productId = (barcode) => `off:${barcode}`;
export const savedId = (kind, id) => `${kind}:${id}`;
export const libraryId = (slug) => `lib:${slug}`;

/**
 * @param {import('@nutrilens/nutrition-engine').NutritionEngine} nutritionEngine
 */
export async function initFoods(nutritionEngine) {
  engine = nutritionEngine;
  await reloadAll();
}

/** False until addWideFoods has run: a search that finds nothing yet may still. */
export let allFoodsLoaded = false;

/**
 * Everything beyond the camera's first dishes, loaded after the diary is on screen.
 * @param {{foods:Record<string,object>}|null} lib parsed nutrition-library.json
 * @param {{nutrients:string[], foods:Array}|null} usda parsed usda-foods.json
 * @param {object[]|null} plate parsed plate-foods.json
 */
export function addWideFoods(lib, usda, plate) {
  for (const f of plate ?? []) plateFoods.set(f.id, f);
  if (usda?.foods) usdaTable = readUsdaTable(usda);
  if (lib?.foods) loadLibrary(lib);
  allFoodsLoaded = true;
}

/** Index the shipped dish library. Names already in the USDA set are skipped. */
function loadLibrary(lib) {
  const words = (s) => (s ?? '').toLowerCase().split(/[^a-z0-9%]+/).filter(Boolean).map(singular);
  library.clear();
  libIndex = [];
  // Never shadow a database food, nor list a camera dish twice (visibleLibrary).
  for (const [slug, f] of (engine ? visibleLibrary(engine, lib.foods) : Object.entries(lib.foods))) {
    const id = libraryId(slug);
    library.set(id, { ...f, id, kind: 'library', brand: 'Estimate' });
    libIndex.push({ id, name: f.name, brand: 'Estimate', words: words(f.name) });
  }
}

export async function reloadAll() {
  const [foods, prods, meals] = await Promise.all([listCustomFoods(), listProducts(), listSavedMeals()]);
  custom.clear();
  for (const f of foods) custom.set(customId(f.id), { ...f, id: customId(f.id), storageId: f.id, kind: 'custom' });
  products.clear();
  for (const p of prods) products.set(productId(p.barcode), { ...p.food, id: productId(p.barcode), kind: 'product' });
  saved.clear();
  for (const m of meals) saved.set(savedId(m.kind, m.id), { ...m, id: savedId(m.kind, m.id), storageId: m.id });
}

export const nutrientMeta = () => engine?.db?.nutrients ?? {};
export const macroKeys = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugars'];

/**
 * Resolve any id to a food record. Saved meals resolve to a synthetic food whose
 * per-100 g values come from the meal's own items, which is what lets a recipe be
 * logged, rescaled and edited exactly like a single food.
 * @param {string} id
 */
export function food(id) {
  if (id == null) return null;
  if (custom.has(id)) return custom.get(id);
  if (products.has(id)) return products.get(id);
  if (plateFoods.has(id)) return plateFood(plateFoods.get(id));
  if (library.has(id)) return library.get(id);
  if (String(id).startsWith('usda:')) return usdaTable.get(id);
  if (saved.has(id)) return mealAsFood(saved.get(id));
  return engine?.food(id) ? { ...engine.food(id), id, kind: 'usda' } : null;
}

/** The record behind an everyday food, under the name and amount people use for it. */
export function plateFood({ id, name, of, grams, unit, each = grams }) {
  const f = food(of);
  if (!f) return null;
  return {
    ...f, id, name, kind: 'plate', brand: undefined,
    portions: [[`1 ${unit}`, each], ...(each === grams ? [] : [['1 serving', grams]])],
    prior: { ...f.prior, servingG: grams, photoG: undefined, minG: undefined, maxG: undefined },
  };
}

/** Saved meals and recipes presented as a food, so one code path logs everything. */
function mealAsFood(meal) {
  const per = perServing({ items: meal.items, servings: meal.servings ?? 1 });
  const per100g = {};
  if (per.grams > 0) {
    for (const [k, v] of Object.entries(per.nutrients)) per100g[k] = v / per.grams * 100;
  }
  return {
    id: meal.id,
    kind: meal.kind,                      // 'meal' | 'recipe'
    name: meal.name,
    brand: meal.kind === 'recipe' ? 'Recipe' : 'Saved meal',
    per100g,
    perServingNutrients: per.nutrients,
    servingGrams: per.grams,
    servingsMade: per.servings,
    items: meal.items,
    portions: [[meal.kind === 'recipe' ? '1 serving' : '1 meal', Math.max(1, Math.round(per.grams))]],
    prior: { servingG: Math.max(1, Math.round(per.grams)) },
    storageId: meal.storageId,
  };
}

/**
 * Serving choices for a food: its own household measures first, then the two
 * universal fallbacks. "1 g" matters more than it looks — it is how people log
 * "237 g of rice" by typing the grams as a serving count.
 * @returns {{label:string, grams:number}[]}
 */
export function servingsFor(foodRecord) {
  const out = [];
  const seen = new Set();
  const add = (label, grams) => {
    const g = Math.round(grams * 100) / 100;
    if (!(g > 0) || seen.has(label)) return;
    seen.add(label);
    out.push({ label, grams: g });
  };
  const own = foodRecord?.portions ?? [];
  // Your own foods and products state one serving; USDA lists many, in no useful order.
  const listed = ['custom', 'product', 'meal', 'recipe', 'plate'].includes(foodRecord?.kind) ? own
    : orderServings(own, { servingG: foodRecord?.kind === 'usda' && String(foodRecord.id).startsWith('usda:') ? null : foodRecord?.prior?.servingG, name: foodRecord?.name });
  for (const [label, grams] of listed) add(label, grams);
  add('100 g', 100);
  add('1 g', 1);
  return out;
}

/** Nutrients for `grams` of a food — always the engine's arithmetic. */
export function nutrients(foodRecord, grams) {
  if (!foodRecord || !engine) return null;
  return engine.forFood(foodRecord, grams, foodRecord.id);
}

/** Calories for `grams`, for list rows where a full table would be noise. */
export const kcalFor = (foodRecord, grams) => Math.round((foodRecord?.per100g?.kcal ?? 0) * grams / 100);

/**
 * Search every source at once. USDA results are ranked by the engine; local
 * items (your own foods, your scans, your meals) are boosted, because a food you
 * created is almost always the one you meant. The camera's dishes come next, then
 * the wider USDA table and the dish library together (searchWide).
 *
 * A quantity is understood and handed back with every hit: "2 eggs" is a search for
 * egg and two servings, "150 g rice" a search for rice and 150 grams.
 * @param {string} query
 * @param {{limit?:number}} [opts]
 * @returns {{id:string, name:string, brand?:string, kind:string, score:number, count:number|null, grams:number|null}[]}
 */
export function search(query, { limit = 40 } = {}) {
  const { food: q, count, grams } = parseQuantity(query);
  if (q.length < 1) return [];
  const typed = q.split(/\s+/).filter(Boolean);
  const tokens = typed.map(singular);
  const local = [];
  for (const rec of [...custom.values(), ...products.values(), ...saved.values()]) {
    const hay = `${rec.name} ${rec.brand ?? ''}`.toLowerCase();
    if (!typed.every((t) => hay.includes(t)) && !tokens.every((t) => hay.includes(t))) continue;
    const f = rec.kind === 'meal' || rec.kind === 'recipe' ? mealAsFood(rec) : rec;
    local.push({
      id: f.id, name: f.name, brand: f.brand, kind: f.kind,
      score: 100 + (hay.startsWith(q) ? 10 : 0),
    });
  }
  const core = new Map();
  const ask = (words) => {
    for (const h of engine?.search(words.join(' '), limit) ?? []) {
      if (!(core.get(h.id)?.score >= h.score)) core.set(h.id, { id: h.id, name: h.name, kind: 'usda', score: h.score });
    }
  };
  ask(tokens);
  // "anda" is an egg and "dahi" a yogurt to the camera's dishes too.
  tokens.forEach((t, i) => { for (const alt of SYNONYMS[t] ?? []) if (alt !== t) ask([...tokens.slice(0, i), alt, ...tokens.slice(i + 1)]); });
  const usda = [...core.values()].sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name));
  // A camera dish leads when its name matches. When only its ingredients or an
  // alias do ("milk" is in breakfast cereal), the real thing goes first.
  const named = usda.filter((h) => h.score >= 4 * tokens.length);
  const mentioned = usda.filter((h) => h.score < 4 * tokens.length);
  return [...local, ...named, ...searchWide(tokens, limit - mentioned.length), ...mentioned]
    .slice(0, limit).map((h) => ({ ...h, count, grams }));
}

/**
 * Everything beyond the camera's dishes: the full USDA table and the dish
 * library, ranked together. An equal match goes to USDA, because its numbers are
 * measured and the library's are estimated.
 */
function searchWide(tokens, limit) {
  const hits = [];
  const seen = new Set();
  const scan = (index, bonus, kind) => {
    for (const e of index) {
      const score = scoreName(e, tokens);
      if (score != null) hits.push({ id: e.id, name: e.name, brand: e.brand, kind, score: score + bonus });
    }
  };
  scan(usdaTable.index, 1, 'usda');
  scan(libIndex, 0, 'library');
  return hits
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .filter((h) => !seen.has(h.name.toLowerCase()) && seen.add(h.name.toLowerCase()))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Mutations — every one refreshes the in-memory view so the UI stays truthful
// ---------------------------------------------------------------------------

/** @param {{id?:number, name:string, brand?:string, per100g:object, portions:Array}} f */
export async function upsertCustomFood(f) {
  const id = await saveCustomFood({ ...f, kind: 'custom', updated: Date.now() });
  await reloadAll();
  return customId(f.id ?? id);
}

export async function removeCustomFood(storageId) {
  await deleteCustomFood(storageId);
  await reloadAll();
}

/** @param {{id?:number, kind:'meal'|'recipe', name:string, servings?:number, items:Array}} m */
export async function upsertSavedMeal(m) {
  const id = await saveSavedMeal({ ...m, updated: Date.now() });
  await reloadAll();
  return savedId(m.kind, m.id ?? id);
}

export async function removeSavedMeal(storageId) {
  await deleteSavedMeal(storageId);
  await reloadAll();
}

/** Cache a scanned product and return its food id. */
export async function rememberProduct(barcode, foodRecord) {
  await putProduct({ barcode, food: foodRecord, ts: Date.now() });
  await reloadAll();
  return productId(barcode);
}

/** A previously scanned product, straight from the cache (works offline). */
export async function cachedProduct(barcode) {
  const hit = products.get(productId(barcode));
  if (hit) return hit;
  const rec = await getProduct(barcode);
  return rec ? { ...rec.food, id: productId(barcode), kind: 'product' } : null;
}

export const listMyFoods = () => [...custom.values()];
export const listMyMeals = () => [...saved.values()].filter((m) => m.kind === 'meal');
export const listMyRecipes = () => [...saved.values()].filter((m) => m.kind === 'recipe');
export const listMyProducts = () => [...products.values()];

/**
 * Build the per-100 g table for a food someone types off a nutrition label.
 * Labels state amounts per serving, so this converts once, at creation time —
 * everything downstream then works in per-100 g like the rest of the app.
 * @param {Record<string, number>} perServingAmounts
 * @param {number} servingGrams
 */
export function per100gFromLabel(perServingAmounts, servingGrams) {
  const per100g = {};
  if (!(servingGrams > 0)) return per100g;
  for (const [k, v] of Object.entries(perServingAmounts)) {
    if (Number.isFinite(v) && v >= 0) per100g[k] = Math.round(v / servingGrams * 100 * 100) / 100;
  }
  return per100g;
}

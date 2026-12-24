/**
 * Build the offline nutrition database + runtime vocabulary from USDA FNDDS.
 *
 * Inputs : tools/data/fndds/**  (FoodData Central survey_food CSV release)
 *          tools/vocabulary.mjs (canonical food vocabulary + FNDDS queries)
 *          app/public/models/swin-food101/config.json (id2label → f101 indices)
 * Outputs: app/public/data/nutrition-db.json
 *          app/public/data/vocabulary.json
 *          tools/data/mapping-report.txt (human review of every mapping)
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VOCABULARY, priorsFor } from './vocabulary.mjs';
import { NUTRIENT_MAP, roundPer100g, spoonMeasures } from './nutrient-map.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fnddsDir = (() => {
  const base = join(root, 'tools/data/fndds');
  const sub = readdirSync(base).find((d) => d.startsWith('FoodData'));
  return join(base, sub);
})();

// --------------------------- tiny CSV parser ---------------------------
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
const load = (f) => parseCSV(readFileSync(join(fnddsDir, f), 'utf8'));

console.log('Loading FNDDS CSVs from', fnddsDir);
const foods = load('food.csv');
const nutrients = load('nutrient.csv');
const foodNutrients = load('food_nutrient.csv');
const portions = load('food_portion.csv');

// --------------------------- nutrient key map ---------------------------
// NUTRIENT_MAP lives in tools/nutrient-map.mjs, shared with the provenance test.

// NOTE: food_nutrient.csv's `nutrient_id` column actually holds the legacy
// `nutrient_nbr`, not `nutrient.id`. Join on nutrient_nbr. "Energy" appears
// twice (KCAL and kJ) — keep the KCAL row only.
const nutrientNbrByName = new Map();
for (const n of nutrients) {
  if (n.name === 'Energy' && n.unit_name !== 'KCAL') continue;
  if (!nutrientNbrByName.has(n.name)) nutrientNbrByName.set(n.name, n.nutrient_nbr);
}
const keyByNutrientId = new Map();
for (const [key, [fnddsName]] of Object.entries(NUTRIENT_MAP)) {
  const nbr = nutrientNbrByName.get(fnddsName);
  if (!nbr) { console.error(`!! nutrient not found in FNDDS: ${fnddsName}`); continue; }
  keyByNutrientId.set(nbr, key);
}

// fdc_id → { key: per100g }
const nutrientsByFood = new Map();
for (const fn of foodNutrients) {
  const key = keyByNutrientId.get(fn.nutrient_id);
  if (!key) continue;
  let rec = nutrientsByFood.get(fn.fdc_id);
  if (!rec) nutrientsByFood.set(fn.fdc_id, (rec = {}));
  rec[key] = parseFloat(fn.amount);
}

// fdc_id → [[label, grams]]
const portionsByFood = new Map();
for (const p of portions) {
  const g = parseFloat(p.gram_weight);
  if (!g || g <= 0) continue;
  // Weights are stored as whole grams, so anything under 0.5 g would round to
  // 0 and offer the user a "0 g" measure worth 0 kcal (FNDDS really does list
  // popcorn "1 kernel" ≈ 0.4 g). Sub-gram measures are useless for logging.
  const grams = Math.round(g);
  if (grams < 1) continue;
  const label = (p.portion_description || p.modifier || '').trim();
  if (!label || /quantity not specified/i.test(label)) continue;
  let list = portionsByFood.get(p.fdc_id);
  if (!list) portionsByFood.set(p.fdc_id, (list = []));
  if (list.length < 6 && !list.some(([l]) => l === label)) list.push([label, grams]);
}

// --------------------------- vocabulary → FNDDS matching ---------------------------
const foodIndex = foods.map((f) => {
  const lower = f.description.toLowerCase();
  const words = lower.split(/[^a-z0-9%]+/).filter(Boolean);
  return { fdcId: f.fdc_id, desc: f.description, lower, words: new Set(words), firstWord: words[0] };
});

function matchQuery(query) {
  const q = query.toLowerCase();
  const tokens = q.split(/[^a-z0-9%]+/).filter(Boolean); // same tokenization as descriptions
  let best = null, bestScore = -Infinity;
  for (const f of foodIndex) {
    // Whole-word matching only. Substring matching caused catastrophic
    // mis-mappings: 'Roti' ⊂ 'ROTIsserie chicken', 'Lassi' ⊂ 'cLASSIc mixed
    // vegetables', 'meat' ⊂ 'no MEAT'.
    if (!tokens.every((t) => f.words.has(t))) continue;
    let score = -f.desc.length;
    if (f.lower === q) score += 1000;
    // FNDDS names the primary food first ("Cake, chocolate…", "Oatmeal,
    // regular…"); a description that *starts* with the query's head token is
    // that food, one that merely mentions it ("Cookie, oatmeal") is not.
    if (f.firstWord === tokens[0]) score += 120;
    if (f.lower.startsWith(q)) score += 80;
    if (/\bNFS\b|NS as to/i.test(f.desc)) score += 25; // generic entries better represent a class
    if (nutrientsByFood.get(f.fdcId)?.kcal == null) score -= 500;
    if (score > bestScore) { bestScore = score; best = f; }
  }
  return best;
}

/**
 * Some dishes have no single FNDDS row that describes them as served. FNDDS
 * lists "Caesar salad, with romaine, no dressing" — nobody eats that — and has
 * no coconut chutney at all. Rather than mis-map them to a food they are not,
 * such entries declare a mass-weighted recipe over FNDDS foods, so every
 * number still traces to USDA data and the mapping report shows the mixture.
 *
 * The literal component 'water' contributes mass but no nutrients, which is
 * how a ground-coconut paste is thinned.
 *
 * @param {[string, number][]} mix  [query, mass fraction]
 * @returns {{per100g:object, desc:string, fdcId:number, portions:[string,number][]}|null}
 */
function buildMix(mix) {
  const per100g = {};
  const parts = [];
  let matchedMass = 0;
  let primary = null;
  for (const [query, share] of mix) {
    if (query === 'water') { parts.push(`${(share * 100).toFixed(0)}% water`); continue; }
    const m = matchQuery(query);
    if (!m) return null;
    const src = nutrientsByFood.get(m.fdcId) ?? {};
    for (const [k, v] of Object.entries(src)) per100g[k] = (per100g[k] ?? 0) + v * share;
    parts.push(`${(share * 100).toFixed(0)}% ${m.desc}`);
    if (!primary || share > primary.share) primary = { ...m, share };
    matchedMass += share;
  }
  if (!primary || matchedMass <= 0) return null;
  return {
    per100g,
    desc: `mixture: ${parts.join(' + ')}`,
    fdcId: Number(primary.fdcId),
    portions: portionsByFood.get(primary.fdcId) ?? [],
  };
}

// The shipped dish library, for vocabulary entries with `lib:` (see above).
const libraryRaw = JSON.parse(readFileSync(join(root, 'app/public/data/nutrition-library.json'), 'utf8'));
const libraryById = new Map(Object.entries(libraryRaw.foods ?? libraryRaw));

const dbFoods = {};
const vocabOut = [];
const reportLines = [];
let unmatched = 0;

// Resolve Food-101 label → logits index from the classifier config.
const swinCfg = JSON.parse(readFileSync(join(root, 'app/public/models/swin-food101/config.json'), 'utf8'));
const f101Index = new Map(Object.entries(swinCfg.id2label).map(([i, l]) => [l, Number(i)]));

for (const entry of VOCABULARY) {
  if (entry.nonFood) {
    vocabOut.push({ id: entry.id, name: entry.name, f101: null, nonFood: true });
    continue;
  }
  let per100g; let fdcId; let fdcDesc; let portionList; let usedQuery;
  if (entry.mix) {
    const mixed = buildMix(entry.mix);
    if (!mixed) {
      unmatched++;
      reportLines.push(`UNMATCHED  ${entry.id}  (mixture: ${entry.mix.map(([q]) => q).join(' + ')})`);
      continue;
    }
    ({ per100g, fdcId, portions: portionList } = mixed);
    // USDA's cup of the main ingredient is not a cup of the dish: 16 g of loose
    // coriander leaves would call a 30 g spoonful of chutney "2 cup".
    if (entry.spoon) portionList = spoonMeasures(entry.rho);
    fdcDesc = mixed.desc;
    usedQuery = 'mix';
  } else if (entry.lib) {
    // A dish USDA does not measure, taken from the shipped dish library
    // (app/public/data/nutrition-library.json: computed at build time and
    // validated, macros + fibre + sugars + saturated fat + sodium, no micros).
    // Marked so the app labels it an estimate and the provenance test traces it
    // to the library instead of to FNDDS.
    const row = libraryById.get(entry.lib);
    if (!row) {
      unmatched++;
      reportLines.push(`UNMATCHED  ${entry.id}  (library: ${entry.lib})`);
      continue;
    }
    per100g = { ...row.per100g };
    fdcId = null;
    fdcDesc = `NutriLens dish library: ${row.name} (estimate)`;
    portionList = (row.portions ?? []).map(([label, grams]) => [label, grams]);
    usedQuery = `lib:${entry.lib}`;
  } else {
    const queries = Array.isArray(entry.fndds) ? entry.fndds : [entry.fndds];
    let match = null;
    for (const q of queries) {
      match = matchQuery(q);
      if (match) { usedQuery = q; break; }
    }
    if (!match) {
      unmatched++;
      reportLines.push(`UNMATCHED  ${entry.id}  (queries: ${queries.join(' | ')})`);
      continue;
    }
    per100g = nutrientsByFood.get(match.fdcId) ?? {};
    fdcId = Number(match.fdcId);
    fdcDesc = match.desc;
    portionList = portionsByFood.get(match.fdcId) ?? [];
  }
  const prior = priorsFor(entry);
  dbFoods[entry.id] = {
    name: entry.name,
    fdcId,
    fdcDesc,
    aliases: entry.syn ?? [],
    per100g: Object.fromEntries(Object.entries(per100g).map(([k, v]) => [k, roundPer100g(v)])),
    portions: portionList,
    prior,
    ...(entry.lib ? { src: 'library', estimate: true, libraryId: entry.lib } : {}),
  };
  const f101 = entry.f101 != null ? f101Index.get(entry.f101) : null;
  if (entry.f101 != null && f101 == null) throw new Error(`bad f101 label: ${entry.f101}`);
  vocabOut.push({ id: entry.id, name: entry.name, f101, nonFood: false });
  reportLines.push(`${entry.id.padEnd(26)} ${String(roundPer100g(per100g.kcal) ?? '??').padStart(5)} kcal/100g  ← [${usedQuery}] ${fdcDesc}`);
}

// Pristine USDA baseline, written before any correction is applied. The
// verification tools read THIS, never the corrected artifact, so re-running them
// re-derives the corrections from USDA instead of "confirming" values they
// already changed. Rebuilt from FNDDS every run, so it is always pristine.
writeFileSync(join(root, 'tools/data/nutrition-db.base.json'), JSON.stringify({ foods: dbFoods }));

// --------------------------- Claude verification overlay ---------------------------
// tools/data/claude-overlay.json is produced by verify-nutrition-claude.mjs and
// adjudicate-claude.mjs: every dish independently recomputed by Claude (Sonnet)
// and cross-checked against these USDA numbers, with a second model (Opus)
// breaking the ties. Where two independent models agree and outvote a
// hand-composed USDA row, the corrected per-100 g lives here; where all sources
// agree, the food is simply stamped verified.
//
// It is committed data, so the build stays offline and reproducible — nothing
// calls a model at build time. Regenerate with `npm run verify:nutrition` then
// `npm run adjudicate:nutrition`. Every correction still has to clear the same
// validation gate below, so a bad overlay entry fails the build rather than
// shipping.
const overlayPath = join(root, 'tools/data/claude-overlay.json');
let ovCorrectedCount = 0; let ovVerifiedCount = 0;
if (existsSync(overlayPath)) {
  const overlay = JSON.parse(readFileSync(overlayPath, 'utf8'));
  for (const [id, ov] of Object.entries(overlay)) {
    const f = dbFoods[id];
    if (!f) continue;
    f.verified = true;
    f.src = ov.source;
    if (ov.score != null) f.verifyScore = ov.score;
    if (ov.per100g) {
      // The overlay is already physically reconciled (fat sub-fractions rescaled
      // to the corrected total in adjudicate-claude.mjs), so apply it verbatim.
      f.per100g = Object.fromEntries(Object.entries(ov.per100g).map(([k, v]) => [k, roundPer100g(v)]));
      if (ov.servingG) f.verifiedServingG = Math.round(ov.servingG);
      ovCorrectedCount++;
    } else {
      ovVerifiedCount++;
    }
  }
  console.log(`Claude overlay: ${ovCorrectedCount} foods corrected, ${ovVerifiedCount} confirmed against USDA`);
}

// --------------------------- validation gate ---------------------------
// The build FAILS if the data is implausible. Five layers:
//  1. Atwater consistency: kcal ≈ 4·protein + 4·carbs + 9·fat (catches join
//     errors and unit mix-ups).
//  2. Physical ranges per 100 g.
//  3. Golden references: well-known foods must match published USDA values
//     (catches semantic mis-mappings like 'Roti' → 'ROTIsserie chicken').
//  4. Shared rows: two foods resolving to identical nutrition must say so.
//  5. Protein floor: a cooked dish made of ~no protein is a mis-match.
//
// Layers 1–2 only see one food at a time and only check that its numbers hang
// together, which is why 'Scallion pancake' → *Pancake syrup* sailed through
// for months: syrup is perfectly self-consistent. Semantic wrongness is only
// visible against something outside the row — a published value (3), a sibling
// food (4), or what the dish is physically made of (5).
const GOLDEN = {
  // id: [kcal, ±kcalTol, protein g, ±proteinTol] per 100 g
  'plain-rice': [130, 20, 2.7, 1],
  banana: [93, 15, 1, 0.6],
  apple: [58, 12, 0.4, 0.4],
  pizza: [270, 45, 11, 3],
  hamburger: [280, 60, 16, 4],
  'boiled-egg': [150, 25, 12.5, 2],
  'chicken-curry': [120, 45, 9, 4],
  chapati: [300, 70, 8, 3.5],
  oatmeal: [70, 25, 2.5, 1.5],
  'apple-pie': [240, 60, 2, 1.5],
  dal: [130, 50, 7, 3],
  'french-fries': [280, 70, 3.5, 1.5],
  avocado: [160, 25, 2, 1],
  'chocolate-cake': [370, 70, 4.5, 2],
  'steamed-broccoli': [40, 25, 3, 1.5],
  'potato-chips': [540, 60, 6.5, 2.5],
  bacon: [470, 90, 34, 8],
  sushi: [140, 50, 5, 3],
  'fried-rice': [175, 45, 4.5, 2],
  'lassi': [80, 40, 3, 2],
  'paneer-tikka': [300, 80, 19, 6],
  coffee: [2, 3, 0.2, 0.3],
  'refried-beans': [90, 25, 5, 2.5],
  gazpacho: [26, 15, 0.8, 0.8],
  'general-tso-chicken': [295, 60, 13, 4],
  tamales: [174, 45, 7.4, 3],
  // Composed or hand-picked rows: FNDDS has no entry that *is* these dishes, so
  // nothing about the name would flag a wrong match. Pinned here instead.
  'spring-onion-pancake': [300, 60, 6, 3],
  'aloo-gobi': [125, 45, 2.5, 1.5],
  'avocado-toast': [210, 45, 5, 2],
  'panna-cotta': [220, 50, 2.6, 1.5],
  'foie-gras': [450, 90, 9, 4],
  'lobster-roll-sandwich': [230, 50, 11.5, 4],
  'butter-chicken': [170, 45, 11, 4],
  'chocolate-bar': [535, 70, 7.7, 3],
  mochi: [265, 60, 3, 2.5],
  poha: [150, 40, 2.8, 1.5],
  'spring-roll-fresh': [115, 35, 5.5, 2.5],
};

/**
 * Foods that legitimately share one FNDDS row, and why. Anything else landing
 * on identical per-100 g values means a query quietly fell through to a
 * generic parent — how Butter chicken became plain chicken curry and Avocado
 * toast became a bare avocado.
 */
const SHARED_ROWS = [
  ['beef-carpaccio', 'beef-tartare'],       // both raw beef, differing only in cut
  ['beignets', 'donuts'],                    // FNDDS has one fried-dough row
  ['filet-mignon', 'steak'],
  ['fried-rice', 'nasi-goreng'],
  ['omelette', 'scrambled-eggs'],            // FNDDS scores them as one food
  ['sashimi', 'tuna-tartare'],
  ['plain-rice', 'onigiri'],                 // onigiri is shaped rice, nothing added
];

/**
 * Prepared dishes that really are almost protein-free. Everything else in a
 * cooked category must clear the floor.
 */
const LOW_PROTEIN_OK = new Set(['congee', 'tomato-soup', 'gazpacho', 'pho']);
const COOKED_CATS = new Set(['flat', 'pile', 'sandwich', 'pastry', 'cake', 'meat', 'seafood', 'egg', 'soup']);
const catById = Object.fromEntries(VOCABULARY.map((v) => [v.id, v.cat]));

const problems = [];
// 0. Coverage: a nutrient we advertise in the UI must actually have data. An
// FNDDS name that resolves to no food rows (the `sugars` → "Sugars, Total"
// case) otherwise ships a column of blanks that no test would notice.
for (const key of Object.keys(NUTRIENT_MAP)) {
  const n = Object.values(dbFoods).filter((f) => f.per100g[key] != null).length;
  if (n === 0) problems.push(`nutrient '${key}' (${NUTRIENT_MAP[key][0]}) has no values in any food — wrong FNDDS name?`);
}
for (const [id, f] of Object.entries(dbFoods)) {
  const { kcal = 0, protein = 0, carbs = 0, fat = 0 } = f.per100g;
  const atwater = 4 * protein + 4 * carbs + 9 * fat;
  if (Math.abs(kcal - atwater) > Math.max(20, atwater * 0.25)) {
    problems.push(`${id}: kcal=${kcal} inconsistent with macros (4P+4C+9F=${atwater.toFixed(0)}) [${f.fdcDesc}]`);
  }
  if (kcal < 0 || kcal > 900 || protein > 45 || fat > 100 || carbs > 95 || protein + carbs + fat > 105) {
    problems.push(`${id}: implausible per-100g values kcal=${kcal} P=${protein} C=${carbs} F=${fat} [${f.fdcDesc}]`);
  }
  // A household measure the user can pick must weigh something.
  for (const [label, grams] of f.portions) {
    if (!(grams >= 1)) problems.push(`${id}: portion "${label}" weighs ${grams} g`);
  }
  // 5. A cooked dish is made of something. Flour, egg, meat, pulses and dairy
  // all carry protein, so a prepared food reporting almost none is not that
  // food — it is a condiment or a syrup wearing its name.
  if (COOKED_CATS.has(catById[id]) && !LOW_PROTEIN_OK.has(id) && protein < 1.5) {
    problems.push(`${id}: ${protein} g protein per 100 g is too little for a ${catById[id]} dish [${f.fdcDesc}]`);
  }
}
// 4. Two foods on identical numbers means one of them fell through to the
// other's row. Declared pairs are exempt; anything new must be justified.
const declared = new Set(SHARED_ROWS.flatMap((g) => g.flatMap((a) => g.map((b) => `${a}|${b}`))));
const byFingerprint = new Map();
for (const [id, f] of Object.entries(dbFoods)) {
  const fp = JSON.stringify(f.per100g);
  if (!byFingerprint.has(fp)) byFingerprint.set(fp, []);
  byFingerprint.get(fp).push(id);
}
for (const ids of byFingerprint.values()) {
  if (ids.length < 2) continue;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (declared.has(`${ids[i]}|${ids[j]}`)) continue;
      problems.push(`${ids[i]} and ${ids[j]} share identical nutrition — one fell through to the other's`
        + ` row [${dbFoods[ids[i]].fdcDesc}]. Fix the query, or add the pair to SHARED_ROWS.`);
    }
  }
}
for (const group of SHARED_ROWS) {
  for (const id of group) if (!dbFoods[id]) problems.push(`SHARED_ROWS names a food not in the DB: ${id}`);
}
for (const [id, [kcal, kTol, protein, pTol]] of Object.entries(GOLDEN)) {
  const f = dbFoods[id];
  if (!f) { problems.push(`golden food missing from DB: ${id}`); continue; }
  if (Math.abs(f.per100g.kcal - kcal) > kTol) {
    problems.push(`${id}: kcal ${f.per100g.kcal} outside golden ${kcal}±${kTol} [${f.fdcDesc}]`);
  }
  if (Math.abs(f.per100g.protein - protein) > pTol) {
    problems.push(`${id}: protein ${f.per100g.protein} outside golden ${protein}±${pTol} [${f.fdcDesc}]`);
  }
}
if (problems.length) {
  console.error(`\nVALIDATION FAILED (${problems.length}):`);
  for (const p of problems) console.error('  ✗', p);
  process.exit(1);
}
console.log(`validation: Atwater + ranges (${Object.keys(dbFoods).length} foods) + ${Object.keys(GOLDEN).length} golden references`
  + ` + shared-row and protein-floor checks — all pass`);

const db = {
  version: '2024-10-31',
  source: 'USDA FoodData Central, Survey Foods (FNDDS 2021-2023), public domain',
  nutrients: Object.fromEntries(Object.entries(NUTRIENT_MAP).map(([k, [, name, unit, rdi]]) => [k, { name, unit, rdi }])),
  foods: dbFoods,
};

writeFileSync(join(root, 'app/public/data/nutrition-db.json'), JSON.stringify(db));
writeFileSync(join(root, 'app/public/data/vocabulary.json'), JSON.stringify(vocabOut));
writeFileSync(join(root, 'tools/data/mapping-report.txt'), reportLines.join('\n'));

const size = JSON.stringify(db).length;
console.log(`foods mapped: ${Object.keys(dbFoods).length}, unmatched: ${unmatched}`);
console.log(`nutrition-db.json: ${(size / 1024).toFixed(0)} KB raw`);
if (unmatched) console.log('review tools/data/mapping-report.txt for UNMATCHED entries');

/**
 * Vitamins and minerals for the dish library, from ingredient recipes.
 *
 * Nobody has analysed most of the library's 1,744 dishes in a laboratory. Their
 * ingredients have been: USDA's SR Legacy table covers them, raw and cooked. So
 * each dish has a recipe (tools/data/library-recipes.txt), and its micronutrients
 * are the sum of what USDA measured in the parts, which is also how USDA itself
 * builds its table of dishes. The recipe is scaled to the dish's energy, because
 * the water in a stew varies far more than what is dissolved in it.
 *
 * How far off is that? `--score` answers with 144 USDA dishes whose recipes were
 * written without sight of their vitamins and minerals
 * (tools/data/recipe-controls.txt). It writes eval/results/MICROS_ACCURACY.md.
 *
 * Usage: node tools/build-library-micros.mjs [--score]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUsda, KEYS } from './usda-source.mjs';
import { NUTRIENT_MAP, roundPer100g } from './nutrient-map.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIBRARY = join(root, 'app/public/data/nutrition-library.json');
const MACROS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugars', 'satFat', 'sodium'];
const MICROS = KEYS.filter((k) => !MACROS.includes(k));

const sr = new Map(loadUsda('sr').map((f) => [f.id, f]));

/** USDA leaves these blank for plants because plants have none, not because nobody looked. */
const PLANT = new Set(['2', '9', '11', '12', '16', '20']);
const NOT_IN_PLANTS = new Set(['vitD', 'vitB12', 'cholesterol']);
const valueOf = (food, key) => food.per100g[key]
  ?? (NOT_IN_PLANTS.has(key) && PLANT.has(food.category) ? 0 : null);

const readLines = (file) => readFileSync(join(root, 'tools/data', file), 'utf8').split('\n')
  .filter((l) => l && !l.startsWith('#'));
const parseRecipe = (name, text) => text.trim().split(/\s+/).map((p) => p.split(':')).map(([id, g]) => {
  if (id !== 'w' && !sr.has(Number(id))) throw new Error(`${name}: no USDA ingredient ${id}`);
  return { food: id === 'w' ? null : sr.get(Number(id)), grams: Number(g) };
});
const readRecipes = (file) => new Map(readLines(file).map((l) => {
  const [name, text] = l.split(' = ');
  return [name, parseRecipe(name, text)];
}));

/** Total of every nutrient in a recipe; null where too much of it has no figure. */
function sum(parts) {
  const out = {};
  const solids = parts.filter((p) => p.food);
  const mass = solids.reduce((s, p) => s + p.grams, 0);
  for (const key of KEYS) {
    let total = 0; let unknown = 0;
    for (const { food, grams } of solids) {
      const v = valueOf(food, key);
      if (v == null) unknown += grams; else total += v * grams / 100;
    }
    out[key] = unknown / mass > 0.2 ? null : total;
  }
  out.alcohol = solids.reduce((s, p) => s + p.food.alcohol * p.grams / 100, 0);
  return { total: out, grams: parts.reduce((s, p) => s + p.grams, 0) };
}

/** Per-100 g figures of a recipe, scaled so its energy is the dish's (by weight when it has next to none). */
function per100g(parts, kcal) {
  const { total, grams } = sum(parts);
  const scale = kcal < 15 || !total.kcal ? 100 / grams : kcal / total.kcal;
  return Object.fromEntries([...KEYS, 'alcohol'].map((k) => [k, total[k] == null ? null : roundPer100g(total[k] * scale)]));
}

/** Share of the dish's energy that two sets of macros disagree about. */
const macroGap = (a, b) => (Math.abs(a.protein - b.protein) * 4 + Math.abs(a.carbs - b.carbs) * 4
  + Math.abs(a.fat - b.fat) * 9) / Math.max(15, b.kcal);

if (process.argv.includes('--score')) score(); else build();

function build() {
  const lib = JSON.parse(readFileSync(LIBRARY, 'utf8'));
  const recipes = readRecipes('library-recipes.txt');
  // Dishes with no estimate of their own: everything comes from the recipe.
  const extra = readLines('extra-dishes.txt').map((l) => l.split(' | '));
  for (const [slug, name, group, serving, text] of extra) {
    const parts = parseRecipe(slug, text);
    const { total, grams } = sum(parts);
    const row = Object.fromEntries(MACROS.map((k) => [k, roundPer100g((total[k] ?? 0) * 100 / grams)]));
    lib.foods[slug] = {
      name, group, per100g: row, portions: [['1 serving', Number(serving)]], prior: { servingG: Number(serving) }, confidence: 0.6,
    };
    recipes.set(slug, parts);
  }
  lib.count = Object.keys(lib.foods).length;
  let single = 0; const drinks = []; const missing = [];
  for (const [slug, f] of Object.entries(lib.foods)) {
    const parts = recipes.get(slug);
    if (!parts) { missing.push(slug); continue; }
    const base = Object.fromEntries(MACROS.map((k) => [k, f.per100g[k]]));
    const got = per100g(parts, base.kcal);
    const usda = parts.length === 1 && parts[0].food;
    if (usda && Math.abs(usda.per100g.kcal - base.kcal) <= Math.max(10, base.kcal * 0.2)
      && macroGap(usda.per100g, base) < 0.25) {
      // The dish is one USDA food: take the measured macros along with the rest.
      for (const k of MACROS) if (usda.per100g[k] != null) base[k] = usda.per100g[k];
      Object.assign(got, Object.fromEntries(MICROS.map((k) => [k, valueOf(usda, k)])));
      single++;
    } else if (f.group === 'drinks' && macroGap(got, base) > 0.25) {
      // Wine and cocktails had their alcohol's energy written down as carbohydrate.
      for (const k of ['protein', 'carbs', 'fat', 'fiber', 'sugars', 'satFat']) if (got[k] != null) base[k] = got[k];
      if (got.alcohol) f.alcohol = got.alcohol;
      drinks.push(f.name);
    }
    // Mono- and polyunsaturated fat have to fit in what the dish's own total
    // leaves beside its saturated fat, whatever fat the recipe came to.
    const room = Math.max(0, base.fat - (base.satFat ?? 0));
    const unsaturated = (got.monoFat ?? 0) + (got.polyFat ?? 0);
    if (unsaturated > room) for (const k of ['monoFat', 'polyFat']) if (got[k] != null) got[k] = roundPer100g(got[k] * room / unsaturated);
    f.per100g = base;
    for (const k of MICROS) if (got[k] != null) f.per100g[k] = got[k];
  }
  if (missing.length) throw new Error(`${missing.length} dishes have no recipe: ${missing.slice(0, 5).join(', ')}`);
  lib.micros = 'USDA SR Legacy ingredients, by recipe (tools/data/library-recipes.txt)';
  writeFileSync(LIBRARY, JSON.stringify(lib));
  const n = Object.values(lib.foods).map((f) => MICROS.filter((k) => f.per100g[k] != null).length);
  console.log(`library: ${n.length} dishes; ${single} taken whole from one USDA food; all ${MICROS.length} micronutrients on `
    + `${n.filter((c) => c === MICROS.length).length}, at least 20 on ${n.filter((c) => c >= 20).length}`);
  console.log(`carbohydrate corrected for alcohol: ${drinks.join(', ')}`);
}

function score() {
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
  const fndds = new Map(loadUsda('fndds').map((f) => [f.id, f.per100g]));
  const rows = [];
  const controls = [...readRecipes('recipe-controls.txt')].map(([name, parts]) => {
    const truth = fndds.get(Number(name.split('#')[1]));
    return { truth, got: per100g(parts, truth.kcal) };
  });
  for (const key of KEYS.filter((k) => !['kcal', 'protein', 'carbs', 'fat', 'fiber', 'satFat', 'sodium', 'sugars'].includes(k))) {
    const [, name, unit, dv] = NUTRIENT_MAP[key];
    const seen = controls.filter((c) => c.got[key] != null && c.truth[key] > 0);
    const rel = seen.map((c) => Math.abs(c.got[key] - c.truth[key]) / c.truth[key]);
    const off = dv ? seen.map((c) => Math.abs(c.got[key] - c.truth[key]) * (400 / c.truth.kcal) / dv * 100) : [];
    rows.push(`| ${name} (${unit}) | ${seen.length} | ${(median(rel) * 100).toFixed(0)}% | ${dv ? `${median(off).toFixed(1)}` : '–'} |`);
  }
  writeFileSync(join(root, 'eval/results/MICROS_ACCURACY.md'), `# How accurate are the estimated vitamins and minerals?

Written by \`node tools/build-library-micros.mjs --score\`.

The library's dishes get their micronutrients from an ingredient recipe. To see
how far off that is, ${controls.length} dishes that USDA publishes full figures for were mixed in,
and their recipes written from the name and macros alone, without sight of the
vitamins and minerals. This table compares the result with USDA.

| Nutrient | dishes | median error | median error, % of Daily Value per 400 kcal |
|---|---|---|---|
${rows.join('\n')}

Read it as a best case. The controls are mostly American dishes with correct
macros; for a regional dish whose macros are themselves estimated, or that needed
a stand-in ingredient, expect worse. Real cooks also differ from any one recipe.
`);
  console.log(`scored ${controls.length} controls -> eval/results/MICROS_ACCURACY.md`);
}

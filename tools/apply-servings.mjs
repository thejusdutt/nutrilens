/**
 * Puts the usual servings of tools/data/servings.tsv on the camera's dishes, and corrects the
 * energy of the library estimates listed in tools/data/library-fixes.json: a soup that was
 * priced without its broth is thinned, all nutrients alike. USDA's own numbers are never changed.
 *
 * Run after anything that rebuilds nutrition-db.json or nutrition-library.json (npm run build:db does).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readUsdaTable } from '../app/src/usda-table.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const files = { db: 'app/public/data/nutrition-db.json', lib: 'app/public/data/nutrition-library.json' };
const text = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, read(f)]));
const usda = readUsdaTable(JSON.parse(read('app/public/data/usda-foods.json')));
const db = JSON.parse(text.db); const lib = JSON.parse(text.lib);

/** The kinds of fat cannot add up to more than the fat: after a correction the unsaturated ones share what is left. */
function wholeFat(p) {
  const rest = Math.max(0, p.fat - (p.satFat ?? 0)); const others = (p.monoFat ?? 0) + (p.polyFat ?? 0);
  if (others <= rest) return;
  for (const k of ['monoFat', 'polyFat']) if (p[k]) p[k] = Math.floor(p[k] * rest / others * 100) / 100;
}

// Foods the library lacked: estimates from typical recipes, for sides the camera learned to see.
for (const [slug, food] of Object.entries(JSON.parse(read('tools/data/library-additions.json')))) {
  // Some are a USDA food with what the camera's version of it needs changed; USDA's own record stays.
  const { from, fix, ...rest } = food;
  lib.foods[slug] = from ? { ...rest, per100g: { ...usda.get(from).per100g, ...fix }, portions: usda.get(from).portions, prior: { servingG: usda.get(from).portions[0]?.[1] ?? 100 } } : food;
  wholeFat(lib.foods[slug].per100g);
}

let servings = 0;
for (const line of read('tools/data/servings.tsv').split('\n').filter((l) => l && !l.startsWith('#'))) {
  const [id, grams, name] = line.split('\t');
  const food = id.startsWith('lib:') ? lib.foods[id.slice(4)] : db.foods[id];
  if (!food) { console.warn(`no food ${id} (${name})`); continue; }
  const servingG = Number(grams);
  if (food.prior?.servingG !== servingG) { food.prior = { ...food.prior, servingG }; servings++; }
}
// What lies on a photo of a dish is not what a person logs without one: three samosas, not one.
// The middle of what was judged on photos the camera learned from (tools/camera/world-seen.txt).
for (const f of [...Object.values(db.foods), ...Object.values(lib.foods)]) if (f.prior) delete f.prior.photoG;
for (const [id, photoG] of Object.entries(JSON.parse(read('tools/data/photo-grams.json')))) {
  const food = id.startsWith('lib:') ? lib.foods[id.slice(4)] : db.foods[id];
  if (!food) throw new Error(`photo-grams.json: no food ${id}`);
  food.prior = { ...food.prior, photoG };
}

let fixed = 0;
for (const [slug, [kcal]] of Object.entries(JSON.parse(read('tools/data/library-fixes.json')))) {
  const { per100g } = lib.foods[slug];
  const by = kcal / per100g.kcal;
  if (Math.abs(by - 1) < 0.005) continue;
  for (const k of Object.keys(per100g)) per100g[k] = Math.round(per100g[k] * by * 100) / 100;
  per100g.kcal = kcal; fixed++;
}
// Values two readers found wrong against USDA and IFCT, each with its reason.
let corrected = 0;
if (existsSync(join(root, 'tools/data/record-fixes.json'))) {
  for (const [id, { fix }] of Object.entries(JSON.parse(read('tools/data/record-fixes.json')))) {
    const food = id.startsWith('lib:') ? lib.foods[id.slice(4)] : db.foods[id];
    if (!food) throw new Error(`record-fixes.json: no food ${id}`);
    for (const [k, v] of Object.entries(fix)) if (food.per100g[k] !== v) { food.per100g[k] = v; corrected++; }
    wholeFat(food.per100g);
  }
}
lib.count = Object.keys(lib.foods).length;
for (const [k, data] of Object.entries({ db, lib })) writeFileSync(join(root, files[k]), JSON.stringify(data) + (text[k].endsWith('\n') ? '\n' : ''));
console.log(`${servings} servings changed, ${fixed} estimates corrected, ${corrected} values corrected`);

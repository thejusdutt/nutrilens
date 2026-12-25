/**
 * Puts the usual servings of tools/data/servings.tsv on the camera's dishes, and corrects the
 * energy of the library estimates listed in tools/data/library-fixes.json: a soup that was
 * priced without its broth is thinned, all nutrients alike. USDA's own numbers are never changed.
 *
 * Run after anything that rebuilds nutrition-db.json or nutrition-library.json (npm run build:db does).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const files = { db: 'app/public/data/nutrition-db.json', lib: 'app/public/data/nutrition-library.json' };
const text = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, read(f)]));
const db = JSON.parse(text.db); const lib = JSON.parse(text.lib);

let servings = 0;
for (const line of read('tools/data/servings.tsv').split('\n').filter((l) => l && !l.startsWith('#'))) {
  const [id, grams, name] = line.split('\t');
  const food = id.startsWith('lib:') ? lib.foods[id.slice(4)] : db.foods[id];
  if (!food) { console.warn(`no food ${id} (${name})`); continue; }
  const servingG = Number(grams);
  if (food.prior?.servingG !== servingG) { food.prior = { ...food.prior, servingG }; servings++; }
}
let fixed = 0;
for (const [slug, [kcal]] of Object.entries(JSON.parse(read('tools/data/library-fixes.json')))) {
  const { per100g } = lib.foods[slug];
  const by = kcal / per100g.kcal;
  if (Math.abs(by - 1) < 0.005) continue;
  for (const k of Object.keys(per100g)) per100g[k] = Math.round(per100g[k] * by * 100) / 100;
  per100g.kcal = kcal; fixed++;
}
for (const [k, data] of Object.entries({ db, lib })) writeFileSync(join(root, files[k]), JSON.stringify(data) + (text[k].endsWith('\n') ? '\n' : ''));
console.log(`${servings} servings changed, ${fixed} estimates corrected`);

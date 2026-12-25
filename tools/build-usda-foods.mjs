/**
 * Pack every USDA food the app does not already list into one offline table.
 *
 * nutrition-db.json holds the ~260 dishes the camera can name. This is the rest:
 * the remaining FNDDS foods (as eaten) and the SR Legacy ingredients (raw rice,
 * dry lentils, spices), so a home cook can weigh what goes into the pot and get
 * measured vitamins and minerals for it.
 *
 * Output: app/public/data/usda-foods.json
 *   { nutrients:[key…], foods:[[name, fdcId, source, values[], portions[[label, g]…]]…] }
 * A null value means USDA has no figure for it. It never means zero.
 *
 * Usage: node tools/build-usda-foods.mjs   (needs npm run fetch-assets)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUsda, KEYS } from './usda-source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = JSON.parse(readFileSync(join(root, 'app/public/data/nutrition-db.json'), 'utf8'));
// A dish built straight from one USDA row would otherwise be listed twice.
const listed = new Set(Object.values(db.foods).filter((f) => !f.fdcDesc.startsWith('mixture:')).map((f) => f.fdcId));

/** Notes for USDA's own programmes, not part of what the food is called. */
const clean = (name) => name.replace(/ \(Includes foods for USDA's Food Distribution Program\)/, '').trim();
/**
 * SR rows for one brand's product as sold before 2018 ("KELLOGG'S…"). Packaged
 * food has a better source here: its own barcode and label.
 */
const branded = (name) => /\b[A-Z][A-Z'&]{3,}/.test(name.replace(/USDA/g, ''));
const SR_SKIP = new Set(['3', '21', '25']); // baby food, fast food and restaurant items

const seen = new Set(Object.values(db.foods).map((f) => f.name.toLowerCase()));
const foods = [];
const add = (rows, source) => {
  for (const f of rows) {
    const name = clean(f.name);
    if (listed.has(f.id) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const portions = [];
    for (const [label, g] of f.portions) if (!portions.some(([l]) => l === label)) portions.push([label, g]);
    foods.push([name, f.id, source, KEYS.map((k) => f.per100g[k] ?? null), portions.slice(0, 8)]);
  }
};
add(loadUsda('fndds'), 'fndds');
add(loadUsda('sr').filter((f) => !SR_SKIP.has(f.category) && !branded(clean(f.name))), 'sr');

const out = join(root, 'app/public/data/usda-foods.json');
writeFileSync(out, JSON.stringify({
  version: 1,
  source: 'USDA FoodData Central: FNDDS 2021-2023 and SR Legacy (2018)',
  nutrients: KEYS,
  foods,
}));
console.log(`usda-foods.json: ${foods.length} foods`);

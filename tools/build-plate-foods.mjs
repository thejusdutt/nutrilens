/**
 * The everyday foods the camera can find, as the app wants them.
 *
 * tools/camera/foods.txt names each food, the nutrition record that prices it, an
 * ordinary amount and what one of it is called. This finds the records and writes
 * app/public/data/plate-foods.json. The numbers stay in the tables they came from; only
 * the calories of the usual amount are repeated, for the camera's judgement of size.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readUsdaTable } from '../app/src/usda-table.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = (f) => JSON.parse(readFileSync(join(root, 'app/public/data', f), 'utf8'));
// Measured numbers before estimated ones, when two tables know the same name.
const byName = new Map();
const add = (id, name, per100g) => { if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), { id, kcal: per100g.kcal }); };
for (const [id, f] of Object.entries(data('nutrition-db.json').foods)) add(id, f.name, f.per100g);
const usda = readUsdaTable(data('usda-foods.json'));
for (const f of usda.index) add(f.id, f.name, usda.get(f.id).per100g);
for (const [slug, f] of Object.entries(data('nutrition-library.json').foods)) add(`lib:${slug}`, f.name, f.per100g);

const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const foods = readFileSync(join(root, 'tools/camera/foods.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((line) => {
  const [name, record, grams, , unit] = line.split('|');
  const { id: of, kcal } = byName.get(record.toLowerCase()) ?? {};
  if (!of) throw new Error(`${name}: no food is called “${record}”`);
  const [, one, each] = /^(.*?)(?: (\d+))?$/.exec(unit);
  return { id: `cam:${slug(name)}`, name, of, grams: Number(grams), kcal: Math.round(kcal * grams / 100), unit: one, ...(each ? { each: Number(each) } : {}) };
});
if (new Set(foods.map((f) => f.id)).size !== foods.length) throw new Error('two foods share an id');
writeFileSync(join(root, 'app/public/data/plate-foods.json'), `[\n${foods.map((f) => JSON.stringify(f)).join(',\n')}\n]\n`);
console.log(`${foods.length} plate foods`);

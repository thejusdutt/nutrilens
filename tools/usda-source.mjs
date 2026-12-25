/**
 * Reads the two USDA FoodData Central releases the app is built from:
 *
 *   FNDDS 2021-2023  foods as people eat them ("Curry, chicken"), 5,400 rows
 *   SR Legacy 2018   single ingredients, raw and cooked ("Lentils, raw"), 7,800
 *
 * tools/fetch-assets.sh downloads both into tools/data/.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NUTRIENT_MAP, roundPer100g } from './nutrient-map.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const KEYS = Object.keys(NUTRIENT_MAP);

/** Minimal quote-aware CSV reader: descriptions contain commas and quotes. */
export function parseCSV(text) {
  const rows = [];
  let row = []; let field = ''; let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; } else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const releaseDir = (name) => {
  const base = join(root, 'tools/data', name);
  const dir = existsSync(base) && readdirSync(base).find((d) => d.startsWith('FoodData'));
  return dir ? join(base, dir) : null;
};
export const hasSource = () => !!releaseDir('fndds') && !!releaseDir('sr');

/** SR Legacy names two of ours differently, and numbers energy in kcal and kJ. */
const SR_IDS = { kcal: '1008', sugars: '2000' };

/**
 * @param {'fndds'|'sr'} which
 * @returns {{id:number, name:string, category:string, per100g:Record<string,number>, alcohol:number, portions:[string,number][]}[]}
 */
export function loadUsda(which) {
  const dir = releaseDir(which);
  if (!dir) throw new Error(`tools/data/${which} is missing: run npm run fetch-assets`);
  const csv = (f) => parseCSV(readFileSync(join(dir, f), 'utf8'));

  // FNDDS rows refer to nutrients by number ("301"), SR rows by id ("1087").
  const idCol = which === 'fndds' ? 'nutrient_nbr' : 'id';
  const byName = new Map(csv('nutrient.csv').map((n) => [n.name, n[idCol]]));
  const keyOf = new Map();
  for (const [key, [name]] of Object.entries(NUTRIENT_MAP)) {
    const id = which === 'fndds'
      ? (key === 'kcal' ? '208' : byName.get(name))
      : (SR_IDS[key] ?? byName.get(name));
    if (!id) throw new Error(`${which}: no nutrient called ${name}`);
    keyOf.set(id, key);
  }
  const per100g = new Map();
  // Not shown in the app, but 7 kcal a gram: a wine's energy makes no sense without it.
  const alcoholId = byName.get('Alcohol, ethyl');
  const alcohol = new Map();
  for (const r of csv('food_nutrient.csv')) {
    if (r.nutrient_id === alcoholId && Number(r.amount) > 0) alcohol.set(r.fdc_id, Number(r.amount));
    const key = keyOf.get(r.nutrient_id);
    if (!key || r.amount === '') continue;
    if (!per100g.has(r.fdc_id)) per100g.set(r.fdc_id, {});
    per100g.get(r.fdc_id)[key] = roundPer100g(Number(r.amount));
  }
  const units = existsSync(join(dir, 'measure_unit.csv')) ? new Map(csv('measure_unit.csv').map((u) => [u.id, u.name])) : new Map();
  const portions = new Map();
  for (const p of csv('food_portion.csv')) {
    const grams = Math.round(Number(p.gram_weight));
    if (!(grams > 0)) continue;
    let label = p.portion_description;
    if (which === 'sr') {
      const unit = p.measure_unit_id === '9999' ? '' : units.get(p.measure_unit_id) ?? '';
      label = [Number(p.amount) || 1, unit, p.modifier].filter(Boolean).join(' ');
    }
    label = label?.trim();
    // "Guideline amount per…" is advice, not a serving.
    if (!label || /^(quantity not specified|guideline amount)/i.test(label)) continue;
    if (!portions.has(p.fdc_id)) portions.set(p.fdc_id, []);
    portions.get(p.fdc_id).push([label, grams]);
  }
  return csv('food.csv').filter((f) => per100g.get(f.fdc_id)?.kcal != null).map((f) => ({
    id: Number(f.fdc_id), name: f.description.trim(), category: f.food_category_id,
    per100g: per100g.get(f.fdc_id), alcohol: alcohol.get(f.fdc_id) ?? 0, portions: portions.get(f.fdc_id) ?? [],
  }));
}

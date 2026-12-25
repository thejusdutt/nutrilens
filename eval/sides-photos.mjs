/**
 * Indian plates with everything beside them, against two judges who did not know of each other.
 *
 * eval/sides-truth.json holds, for 116 photos no training saw, every food with its grams and the
 * calories and macros of the plate, twice: from two independent careful looks by Claude. They
 * differ by 10% in calories and name the same foods 92% of the time, which is about as well as
 * one can do from a photo. The truth here is their mean, and the foods both of them list.
 *
 * The photos cannot be redistributed. `photo` names the row in Dashyash/indian_cuisine_dataset;
 * put them in eval/data/sides/<id>.jpg.
 *
 * Usage: node eval/sides-photos.mjs [folder] [--part 0/3]    a part writes its rows and ends;
 *        node eval/sides-photos.mjs --join 3                 puts three parts together
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeImage } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const folder = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !['--part', '--join'].includes(all[i - 1])) ?? join(root, 'eval/data/sides');
const truth = JSON.parse(readFileSync(join(root, 'eval/sides-truth.json'), 'utf8'));
const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat'];
const partFile = (k) => join(tmpdir(), `nutrilens-sides-${k}.json`);

/** Names near enough that nobody would call one a mistake for the other. */
const FAMILY = [
  ['coconut chutney', /coconut chutney|peanut chutney/], ['tomato chutney', /tomato chutney|onion chutney|chilli sauce|red chutney/], ['green chutney', /green chutney/],
  ['sambar', /sambar|rasam/], ['potato palya', /aloo masala|spiced potato|boiled potato/], ['tamarind chutney', /tamarind|chutney sweet|dipping/], ['dosa', /dosa|uttapam/],
  ['flatbread', /chapati|roti|naan|paratha|poori|bhatura|kulcha/], ['bun', /bread roll|pav$|bun/], ['chickpeas', /chana|chole|chickpea/], ['curry', /curry|masala|paneer|kurma|korma|dal|rajma/],
  ['tea', /tea|chai/], ['coffee', /coffee/], ['onion', /onion/], ['yogurt', /yogurt|raita|curd/], ['rice', /rice|biryani|pulao/],
];
const family = (name) => { const n = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\(.*?\)/g, '').trim(); return FAMILY.find(([, re]) => re.test(n))?.[0] ?? n; };

let rows = [];
if (arg('--join')) {
  for (let k = 0; k < Number(arg('--join')); k++) rows.push(...JSON.parse(readFileSync(partFile(k), 'utf8')));
} else {
  const [part, parts] = (arg('--part') ?? '0/1').split('/').map(Number);
  const { analyse, engine } = await createPipeline();
  for (const [id] of Object.entries(truth).filter((_, i) => i % parts === part)) {
    const file = join(folder, `${id}.jpg`);
    if (!existsSync(file)) continue;
    const { items } = await analyse(await decodeImage(readFileSync(file)));
    const { nutrients } = engine.aggregate(items.map(({ id: food, grams }) => ({ id: food, grams })));
    rows.push({ id, got: NUTRIENTS.map((k) => nutrients[k]?.value ?? 0), foods: items.map((i) => engine.food(i.id).name) });
  }
  if (arg('--part')) { writeFileSync(partFile(part), JSON.stringify(rows)); process.exit(); }
}
if (!rows.length) { console.error(`no photos in ${folder}`); process.exit(1); }

const mean = (id, k) => (truth[id].judges[0][k] + truth[id].judges[1][k]) / 2;
const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
const off = NUTRIENTS.map((k, i) => `${Math.round(100 * sum((r) => Math.abs(r.got[i] - mean(r.id, k))) / sum((r) => mean(r.id, k)))}%`);
const near = rows.filter((r) => Math.abs(r.got[0] - mean(r.id, 'kcal')) <= Math.max(50, mean(r.id, 'kcal') * 0.25)).length;
const total = Math.round(100 * (sum((r) => r.got[0]) / sum((r) => mean(r.id, 'kcal')) - 1));
let found = 0; let there = 0; let right = 0; let listed = 0; const missed = {};
for (const r of rows) {
  const [a, b] = truth[r.id].judges.map((j) => new Set(j.foods.map((f) => family(f[0]))));
  const got = new Set(r.foods.map(family));
  for (const f of a) if (b.has(f)) { there++; if (got.has(f)) found++; else missed[f] = (missed[f] ?? 0) + 1; }
  for (const f of got) { listed++; if (a.has(f) || b.has(f)) right++; }
}
const table = `| | before | now | two careful looks differ by |
|---|---|---|---|
| calories, protein, carbohydrate, fat off by | 27%, 26%, 26%, 33% | **${off.join(', ')}** | 10%, 12%, 9%, 11% |
| calories within 25% or 50 kcal | 59 of 116 | **${near} of ${rows.length}** | |
| all plates added up | -24% | **${total}%** | |
| foods found, of those both looks list | 205 of 323 | **${found} of ${there}** | |
| foods listed that at least one look has too | 211 of 251 | **${right} of ${listed}** | |`;
console.log(table);
console.log('missed most:', Object.entries(missed).sort((p, q) => q[1] - p[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', '));
if (rows.length === Object.keys(truth).length) {
  writeFileSync(join(root, 'eval/results/SIDES_PHOTOS.md'), `# Indian plates and what lies beside them

${rows.length} photos no training saw, scored by \`node eval/sides-photos.mjs\`.

${table}

The truth is the mean of two careful looks at each photo by Claude that knew nothing of each other,
not a scale. "Before" is the version of 25 December 2026 that answered a dosa with chutney and
potato palya with the dosa alone.

Missed most often: ${Object.entries(missed).sort((p, q) => q[1] - p[1]).slice(0, 8).map(([k, v]) => `${k} (${v})`).join(', ')}.
`);
}

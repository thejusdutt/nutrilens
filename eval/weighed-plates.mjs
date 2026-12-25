/**
 * How close is a photo to the truth, when the truth came off a kitchen scale? And what
 * does it take to come closer?
 *
 * Nutrition5k (Google Research, CC BY 4.0): plates photographed from above in two canteens,
 * every ingredient weighed. Scored are the photo alone and the photo with what a person
 * could add to it: the weight of the plate, the right names, the weight of each food.
 *
 * Usage: node eval/weighed-plates.mjs <dir with meta.json and <id>.png> [--n 150] [--split test] [--part i/k] [--json out] [--report]
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withAmounts } from '@nutrilens/plate-analyzer';
import { decodeImage, root } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const args = process.argv.slice(2);
const opt = (name, d) => (args.includes(name) ? args[args.indexOf(name) + 1] : d);
const dir = args[0];
const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
const [part, of] = opt('--part', '0/1').split('/').map(Number);
const ids = Object.keys(meta).filter((id) => meta[id].split === opt('--split', 'test') && existsSync(join(dir, `${id}.png`)))
  .slice(0, Number(opt('--n', 150))).filter((_, i) => i % of === part);

// What an ingredient of Nutrition5k is among the camera's foods, where it is one of them.
const plateFoods = new Map(JSON.parse(readFileSync(join(root, 'app/public/data/plate-foods.json'), 'utf8')).map((f) => [f.name, f.id]));
const idOf = new Map(readFileSync(join(root, 'tools/camera/ingredients.txt'), 'utf8').split('\n').filter((l) => l.includes(' = ')).map((l) => l.split(' = ')).map(([a, b]) => [a, plateFoods.get(b)]));
const exact = readFileSync(join(root, 'eval/weighed-names.txt'), 'utf8').split('\n').filter((l) => l.includes(' = ')).map((l) => l.split(' = '));
const MACROS = ['kcal', 'protein', 'carb', 'fat'];
const MICROS = ['fiber', 'calcium', 'iron', 'magnesium', 'potassium', 'sodium', 'zinc', 'vitA', 'vitC', 'vitB6', 'vitB12', 'folate', 'vitK'];

const { analyse, engine } = await createPipeline();
const records = new Map(Object.entries(engine.db.foods).map(([id, f]) => [f.name, id]));
for (const [name, record] of exact) { if (!records.has(record)) throw new Error(`no record is called ${record}`); idOf.set(name, records.get(record)); }
const add = (items) => {
  const t = engine.aggregate(items.map((i) => ({ id: i.id, grams: i.grams }))).nutrients;
  return Object.fromEntries([...MACROS, ...MICROS].map((k) => [k, t[k === 'carb' ? 'carbs' : k]?.value ?? 0]));
};
const rows = [];
for (const id of ids) {
  const truth = meta[id];
  const { items, result } = await analyse(await decodeImage(readFileSync(join(dir, `${id}.png`))));
  const foodById = (x) => engine.food(x);
  const ways = { photo: items, scale: withAmounts(items, result.seen, foodById, { weight: truth.mass }) };
  // The same ingredient twice, or two ingredients that are one food here, is one line.
  const real = new Map(); let mapped = 0;
  for (const [name, grams] of truth.ingr) if (idOf.get(name)) { real.set(idOf.get(name), (real.get(idOf.get(name)) ?? 0) + grams); mapped += grams; }
  const whole = real.size && mapped >= truth.mass * 0.95;
  if (whole) {
    const named = [...real.keys()].map((x) => ({ id: x, prob: 1 }));
    ways.names = withAmounts(named, result.seen, foodById);
    ways.namesScale = withAmounts(named, result.seen, foodById, { weight: truth.mass });
    ways.each = [...real].map(([x, grams]) => ({ id: x, grams }));
  }
  rows.push({ id, whole, want: truth, got: Object.fromEntries(Object.entries(ways).map(([k, v]) => [k, add(v)])), items: items.map((i) => [i.id, i.grams]) });
}
if (args.includes('--json')) writeFileSync(opt('--json'), JSON.stringify(rows));

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const off = (list, way, k, want) => Math.round(mean(list.map((r) => Math.abs(r.got[way][k] - want(r)))) / mean(list.map(want)) * 100);
/** Vitamins and minerals were not measured: the truth is USDA's figure for what was weighed. */
const micro = (list, way) => { const e = MICROS.filter((k) => mean(list.map((r) => r.got.each[k])) > 0).map((k) => off(list, way, k, (r) => r.got.each[k])).sort((a, b) => a - b); return e[Math.floor(e.length / 2)]; };
const known = rows.filter((r) => r.whole);
const LINES = [['Photo alone', 'photo'], ['+ the weight of the whole plate', 'scale'], ['+ the right names, no scale', 'names'], ['+ the right names and the weight of the plate', 'namesScale'], ['+ every food weighed', 'each']];
const table = LINES.map(([name, way]) => `| ${name} | ${MACROS.map((k) => `${off(known, way, k, (r) => r.want[k])}%`).join(' | ')} | ${way === 'each' ? '–' : `${micro(known, way)}%`} |`).join('\n');
const all = `| Photo alone | ${MACROS.map((k) => `${off(rows, 'photo', k, (r) => r.want[k])}%`).join(' | ')} |\n| + the weight of the whole plate | ${MACROS.map((k) => `${off(rows, 'scale', k, (r) => r.want[k])}%`).join(' | ')} |`;
console.log(`${rows.length} weighed plates (kcal, protein, carbohydrate, fat)\n${all}\n\n${known.length} of them made of foods the camera has a record for (… , vitamins and minerals)\n${table}`);
if (args.includes('--report')) {
  writeFileSync(join(root, 'eval/results/WEIGHED_PLATES.md'), `# How close is a photo to the scale?

Written by \`eval/weighed-plates.mjs --report\` on Nutrition5k (Google Research, CC BY 4.0): canteen
plates photographed from above, every ingredient weighed, none of them in the training photos.
The figures are the average error divided by the average plate.

## All ${rows.length} plates

| | calories | protein | carbohydrate | fat |
|---|---|---|---|---|
${all}

## What it takes to come closer

The ${known.length} plates made only of foods the app has a record for:

| | calories | protein | carbohydrate | fat | vitamins and minerals¹ |
|---|---|---|---|---|---|
${table}

¹ The middle one of ${MICROS.length}. They were not measured in the dataset; the truth is USDA's figure for
the foods that were weighed.

The last line is not zero because the same food is not the same everywhere: it compares USDA's figure for
"chicken breast" with the dataset's for the chicken that was served. No photo can do better than that line.
`);
}

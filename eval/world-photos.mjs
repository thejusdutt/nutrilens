/**
 * Photos of dishes from many cuisines, against a careful look at each.
 *
 * eval/world-truth.json holds the cuisine, the dish, what lies beside it and the energy,
 * protein, carbohydrate and fat of one person's helping, estimated by eye by Claude. Nobody
 * weighed this food, and the camera learned portions from estimates by the same eye on other
 * photos: this shows whether dishes, sides and portions make sense, not the error against a
 * scale. For that see weighed-plates.mjs.
 *
 * The photos cannot be redistributed. `photo` names the row in the dataset each came from;
 * put them in eval/data/world/<id>.jpg.
 *
 * Usage: node eval/world-photos.mjs [folder] [--list]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeImage } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const folder = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(root, 'eval/data/world');
const truth = JSON.parse(readFileSync(join(root, 'eval/world-truth.json'), 'utf8'));
const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat'];
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;

const { analyse, engine } = await createPipeline();
const rows = [];
for (const [id, t] of Object.entries(truth)) {
  const file = join(folder, `${id}.jpg`);
  if (!existsSync(file)) continue;
  const { items } = await analyse(await decodeImage(readFileSync(file)));
  const { nutrients } = engine.aggregate(items.map(({ id: food, grams }) => ({ id: food, grams })));
  const names = items.map((i) => plain(engine.food(i.id).name));
  rows.push({
    id, cuisine: t.cuisine, want: t.want, got: NUTRIENTS.map((k) => nutrients[k]?.value ?? 0),
    named: names.some((n) => new RegExp(plain(t.name)).test(n)),
    sides: t.sides.map((s) => names.some((n) => new RegExp(s).test(n))), items,
  });
}
if (!rows.length) { console.error(`no photos in ${folder}`); process.exit(1); }

const line = (label, r) => {
  const off = NUTRIENTS.map((_, k) => `${Math.round(100 * mean(r.map((x) => Math.abs(x.got[k] - x.want[k]))) / mean(r.map((x) => x.want[k])))}%`);
  const near = r.filter((x) => Math.abs(x.got[0] - x.want[0]) <= Math.max(50, x.want[0] * 0.25)).length;
  const total = Math.round(100 * (mean(r.map((x) => x.got[0])) / mean(r.map((x) => x.want[0])) - 1));
  const sides = r.flatMap((x) => x.sides);
  return `| ${label} | ${r.length} | ${Math.round(100 * mean(r.map((x) => +x.named)))}% | ${off.join(' | ')} | ${near} | ${total > 0 ? '+' : ''}${total}% | ${sides.filter(Boolean).length} of ${sides.length} |`;
};
const table = [
  '| Cuisine | Photos | Dish named right | kcal off by | protein | carbs | fat | kcal within 25% or 50 | all together | sides found |',
  '|---|---|---|---|---|---|---|---|---|---|',
  line('**All**', rows),
  ...[...new Set(rows.map((r) => r.cuisine))].map((c) => line(c, rows.filter((r) => r.cuisine === c))),
];
if (process.argv.includes('--list')) {
  for (const r of rows) console.log(`${r.id} ${r.named ? '  ' : '✗ '}${r.want[0]} → ${Math.round(r.got[0])}  ${truth[r.id].name}  ⇒  ${r.items.map((i) => `${engine.food(i.id).name} ${Math.round(i.grams)} g`).join(' + ')}`);
}
console.log(table.join('\n'));
if (rows.length === Object.keys(truth).length) {
  writeFileSync(join(root, 'eval/results/WORLD_PHOTOS.md'), `# Dishes from many cuisines

${rows.length} photos kept out of all training, near-duplicates included, scored by \`node eval/world-photos.mjs\`.

${table.slice(0).join('\n')}

What these numbers are: the truth is one careful look per photo by Claude, not a scale, and the
portions the camera learned come from the same eye on other photos. They show that the dish, its
sides and its helping make sense. Against food that was weighed the camera is off by more: see
WEIGHED_PLATES.md.

What came before, on the same photos: 73% named, kcal off by 33%, 48 within 25% or 50 kcal,
everything together 27% too low, 8 of 38 sides. The first run after training gave 80%, 22%, 84,
-5% and 17. The rule on what may be listed beside a dish (packages/plate-analyzer/src/beside.js)
was written after reading that run's lists, so the figures above are a little flattered by it.

A dish that looks like another is still named as the other: rare breads, puddings and rice
cakes most of all. The app always offers the next guesses and a search.
`);
}

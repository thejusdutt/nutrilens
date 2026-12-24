/**
 * How close is a photo to the truth, when the truth came off a kitchen scale?
 *
 * vision-bench.mjs scores against what a careful person would estimate from the
 * same picture. This scores against Nutrition5k (Google Research, CC BY 4.0):
 * plates photographed from above in two canteens, every ingredient weighed.
 * They are assorted buffet plates, not single dishes, so this is a hard case.
 *
 * Usage: node eval/weighed-plates.mjs <dir with meta.json and <id>.png> [--n 150] [--split test] [--part i/k] [--report]
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeImage, root } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const args = process.argv.slice(2);
const opt = (name, d) => (args.includes(name) ? args[args.indexOf(name) + 1] : d);
const dir = args[0];
const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
const [part, of] = opt('--part', '0/1').split('/').map(Number);
const ids = Object.keys(meta).filter((id) => meta[id].split === opt('--split', 'test') && existsSync(join(dir, `${id}.png`)))
  .slice(0, Number(opt('--n', 150))).filter((_, i) => i % of === part);

const { analyse } = await createPipeline();
const rows = [];
for (const id of ids) {
  const { items, engine } = await analyse(await decodeImage(readFileSync(join(dir, `${id}.png`))));
  const t = engine.aggregate(items.map((i) => ({ id: i.id, grams: i.grams }))).nutrients;
  const got = { mass: items.reduce((s, i) => s + i.grams, 0), kcal: t.kcal?.value ?? 0, protein: t.protein?.value ?? 0, carb: t.carbs?.value ?? 0, fat: t.fat?.value ?? 0 };
  rows.push({ id, items: items.map((i) => [i.id, Math.round(i.grams)]), got, want: meta[id] });
}
if (args.includes('--json')) writeFileSync(opt('--json'), JSON.stringify(rows));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const lines = ['mass', 'kcal', 'protein', 'carb', 'fat'].map((k) => {
  const off = mean(rows.map((r) => Math.abs(r.got[k] - r.want[k])));
  const real = mean(rows.map((r) => r.want[k]));
  const unit = k === 'kcal' ? 'kcal' : 'g';
  return `| ${{ mass: 'Weight', kcal: 'Calories', protein: 'Protein', carb: 'Carbohydrate', fat: 'Fat' }[k]} | ${real.toFixed(0)} ${unit} | ${off.toFixed(0)} ${unit} | ${(off / real * 100).toFixed(0)}% |`;
});
console.log(`${rows.length} weighed plates\n${lines.join('\n')}`);
if (args.includes('--report')) {
  writeFileSync(join(root, 'eval/results/WEIGHED_PLATES.md'), `# How close is a photo to the scale?

Written by \`eval/weighed-plates.mjs --report\`: ${rows.length} canteen plates from Nutrition5k
(Google Research, CC BY 4.0), photographed from above, every ingredient weighed.

| | average plate | average error | error / average plate |
|---|---|---|---|
${lines.join('\n')}

Most of these plates hold several unrelated foods, and the app names one dish and
gives it that dish's typical serving. **A photo of a mixed plate is a rough guess**;
VISION_BENCH.md, scored against what a person would estimate from the same picture,
is kinder. For a number to rely on, weigh the food and enter the grams.
`);
}

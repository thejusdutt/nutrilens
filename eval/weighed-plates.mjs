/**
 * How close is a photo to the truth, when the truth came off a kitchen scale?
 *
 * vision-bench.mjs scores against what a careful person would estimate from the
 * same picture. This scores against Nutrition5k (Google Research, CC BY 4.0):
 * plates photographed from above in two canteens, every ingredient weighed.
 * They are assorted buffet plates, not single dishes, so this is a hard case.
 *
 * Usage: node eval/weighed-plates.mjs <dir with meta.json and <id>.png> [--n 150] [--split test] [--part i/k]
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeImage } from './lib/node-runtime.mjs';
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
console.log(`${rows.length} weighed plates`);
for (const k of ['mass', 'kcal', 'protein', 'carb', 'fat']) {
  const mae = mean(rows.map((r) => Math.abs(r.got[k] - r.want[k])));
  console.log(`${k.padEnd(8)} off by ${mae.toFixed(0).padStart(4)} on average = ${(mae / mean(rows.map((r) => r.want[k])) * 100).toFixed(0)}% of the mean`);
}

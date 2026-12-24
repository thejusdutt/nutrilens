/**
 * Photos people really took of what they ate, against what a careful look says.
 *
 * The dish benchmark is tidy pictures of named dishes. This is a slice of toast, half
 * a banana, a glass of water: 57 photos drawn at random from FoodNExTDB (AI4Food
 * study, MIT licence). eval/daily-truth.json holds estimates made by eye, before any
 * output was seen, so "error" here means distance from a careful guess, not a scale.
 *
 * Usage: node eval/daily-photos.mjs <dir with NN.jpg> [--json out.json]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeImage, root } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const dir = process.argv[2];
const { photos } = JSON.parse(readFileSync(join(root, 'eval/daily-truth.json'), 'utf8'));
const { analyse } = await createPipeline();
const rows = [];
for (const [id, [kcal, protein, carb, fat, what]] of Object.entries(photos).sort()) {
  const file = join(dir, `${id}.jpg`);
  if (!existsSync(file)) continue;
  const { items, engine } = await analyse(await decodeImage(readFileSync(file)));
  const t = engine.aggregate(items.map((i) => ({ id: i.id, grams: i.grams }))).nutrients;
  rows.push({
    id, what, said: items.map((i) => `${engine.food(i.id).name} ${Math.round(i.grams)} g (${Math.round((i.prob ?? 0) * 100)}%)`).join(' + '),
    want: { kcal, protein, carb, fat }, got: { kcal: t.kcal?.value ?? 0, protein: t.protein?.value ?? 0, carb: t.carbs?.value ?? 0, fat: t.fat?.value ?? 0 },
  });
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
for (const r of rows) console.log(`${r.id} ${String(r.want.kcal).padStart(4)} → ${String(Math.round(r.got.kcal)).padStart(4)}  ${r.what}  ⇒  ${r.said}`);
for (const k of ['kcal', 'protein', 'carb', 'fat']) {
  const off = mean(rows.map((r) => Math.abs(r.got[k] - r.want[k]))); const real = mean(rows.map((r) => r.want[k]));
  console.log(`${k}: off by ${off.toFixed(1)} on average, of ${real.toFixed(1)} (${Math.round(off / real * 100)}%)`);
}
const near = rows.filter((r) => Math.abs(r.got.kcal - r.want.kcal) <= Math.max(50, r.want.kcal * 0.25)).length;
console.log(`${near} of ${rows.length} within 25% or 50 kcal`);
if (process.argv.includes('--json')) writeFileSync(process.argv[process.argv.indexOf('--json') + 1], JSON.stringify(rows));

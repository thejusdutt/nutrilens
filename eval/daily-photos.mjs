/**
 * Photos people really took of what they ate, against what a careful look says.
 *
 * The dish benchmark is tidy pictures of named dishes. This is a slice of toast, half a
 * banana, a glass of water: photos drawn at random from FoodNExTDB (AI4Food study).
 * eval/daily-truth.json holds calories and macros estimated by eye, before any output was
 * seen, so "off" means distance from a careful guess, not from a scale.
 *
 * It has two halves. The first was looked at while the camera was made. The second is
 * sealed: look at it when nothing is left to change, or it stops being a test.
 *
 * Usage: node eval/daily-photos.mjs [--sealed] [--json out.json] [--dir photos]
 *   --sealed   score both halves and write eval/results/DAILY_PHOTOS.md
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeImage, root } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const read = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const truth = read('eval/daily-truth.json');
const source = read('eval/daily-photos.json');
const SITE = 'https://huggingface.co/datasets/AustinNaung/FoodNExtDB_dataset/resolve/main/';
const dir = arg('--dir') ?? join(root, 'eval/data/daily');
const KEYS = [['kcal', 'kcal'], ['protein', 'protein'], ['carb', 'carbs'], ['fat', 'fat']];

/** The photo, fetched the first time. */
async function photo(key) {
  const file = join(dir, `${key}.jpg`);
  if (!existsSync(file)) {
    mkdirSync(join(file, '..'), { recursive: true });
    const res = await fetch(SITE + source[key]);
    if (!res.ok) throw new Error(`${source[key]}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return decodeImage(readFileSync(file));
}

const { analyse } = await createPipeline();
async function score(half) {
  const rows = [];
  for (const [id, [kcal, protein, carb, fat, what]] of Object.entries(truth[half]).sort()) {
    const { items, engine } = await analyse(await photo(`${half}/${id}`));
    const t = engine.aggregate(items.map((i) => ({ id: i.id, grams: i.grams }))).nutrients;
    rows.push({
      id, what, person: source[`${half}/${id}`].split('/')[0], want: { kcal, protein, carb, fat },
      got: Object.fromEntries(KEYS.map(([k, n]) => [k, t[n]?.value ?? 0])),
      said: items.map((i) => `${engine.food(i.id).name} ${Math.round(i.grams)} g`).join(' + '),
    });
  }
  return rows;
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const off = (rows, k) => Math.round(mean(rows.map((r) => Math.abs(r.got[k] - r.want[k]))) / mean(rows.map((r) => r.want[k])) * 100);
const near = (rows) => rows.filter((r) => Math.abs(r.got.kcal - r.want.kcal) <= Math.max(50, r.want.kcal * 0.25)).length;
const total = (rows) => Math.round((rows.reduce((s, r) => s + r.got.kcal, 0) / rows.reduce((s, r) => s + r.want.kcal, 0) - 1) * 100);
const tell = (name, rows) => console.log(`${name}: ${KEYS.map(([k]) => `${k} off by ${off(rows, k)}%`).join(', ')}; ${near(rows)} of ${rows.length} within 25% or 50 kcal; all together ${total(rows)}%`);

const open = await score('photos');
for (const r of open) console.log(`${r.id} ${String(r.want.kcal).padStart(4)} → ${String(Math.round(r.got.kcal)).padStart(4)}  ${r.what}  ⇒  ${r.said}`);
tell('open half', open);
if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify(open));
if (process.argv.includes('--sealed')) {
  const sealed = await score('sealed');
  const known = new Set(open.map((r) => r.person));
  const strangers = sealed.filter((r) => !known.has(r.person));
  tell('sealed half', sealed);
  tell('people the camera never saw', strangers);
  const before = read('eval/daily-before.json');
  const line = (name, a, b) => `| ${name} | ${a.n} | ${a.kcal}% → **${b.kcal}%** | ${a.protein}% → ${b.protein}% | ${a.carb}% → ${b.carb}% | ${a.fat}% → ${b.fat}% | ${a.near} → **${b.near}** | ${a.total}% → ${b.total}% |`;
  const sum = (rows) => ({ n: rows.length, ...Object.fromEntries(KEYS.map(([k]) => [k, off(rows, k)])), near: near(rows), total: total(rows) });
  writeFileSync(join(root, 'eval/results/DAILY_PHOTOS.md'), `# Photos of daily life

Written by \`node eval/daily-photos.mjs --sealed\`. Photos drawn at random from what people in a
nutrition study ate: how far are calories and macros from what a careful look says? The first
number is the 85 MB camera this one replaced, the second is the camera that ships.

| photos | n | calories off by | protein | carbohydrate | fat | within 25% or 50 kcal | all photos added up |
|---|---|---|---|---|---|---|---|
${line('Open half, looked at while the camera was made', before.photos, sum(open))}
${line('**Sealed half, scored once at the end**', before.sealed, sum(sealed))}
${line('of which: people in no training photo', before.strangers, sum(strangers))}

"Off by" is the mean distance divided by the mean truth, so a 400 kcal meal counts for more than
an apple. "All photos added up" is what is left when the misses above and below cancel out, as they
do over a day or a week.

**The truth here is an estimate too**: made by eye, by Claude, from the same single photo, before any
output was seen. It cannot see the oil in a pan. Against a scale, see WEIGHED_PLATES.md.

## The sealed photos one by one

| what a careful look says | kcal | what the camera says | kcal |
|---|---|---|---|
${sealed.map((r) => `| ${r.what} | ${r.want.kcal} | ${r.said} | ${Math.round(r.got.kcal)} |`).join('\n')}
`);
}

/**
 * The larger test on photos of daily life: 335 photos of 22 people the camera never saw.
 * daily-photos.mjs has the older, smaller one, whose 57 sealed photos turned out too few to
 * tell a better camera from a lucky one.
 *
 * The photos are FoodNExTDB's (MIT licence stated on the copy), under their own file names.
 *
 * Usage: node eval/everyday-photos.mjs <folder with the photos> [--report]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeImage } from './lib/node-runtime.mjs';
import { createPipeline } from './lib/pipeline.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const folder = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(root, 'eval/data/everyday');
const truth = JSON.parse(readFileSync(join(root, 'eval/everyday-truth.json'), 'utf8'));
const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat'];
/** The camera of 25 December 2026 (13 MB), on the same photos. */
const BEFORE = { choose: '33%, 50%, 49%, 58%; 121 near; -5%', sealed: '36%, 49%, 52%, 56%; 82 near; -3%', all: '34%, 50%, 50%, 57%; 203 near; -4%' };

const { analyse, engine } = await createPipeline();
const rows = [];
for (const set of ['choose', 'sealed']) {
  for (const [file, want] of Object.entries(truth[set])) {
    if (!existsSync(join(folder, file))) continue;
    const { items } = await analyse(await decodeImage(readFileSync(join(folder, file))));
    const { nutrients } = engine.aggregate(items.map(({ id, grams }) => ({ id, grams })));
    rows.push({ set, want, got: NUTRIENTS.map((k) => nutrients[k]?.value ?? 0) });
  }
}
if (!rows.length) { console.error(`no photos in ${folder}`); process.exit(1); }

const sum = (r, f) => r.reduce((s, x) => s + f(x), 0);
const line = (label, r, before) => {
  const off = NUTRIENTS.map((_, k) => `${Math.round(100 * sum(r, (x) => Math.abs(x.got[k] - x.want[k])) / sum(r, (x) => x.want[k]))}%`);
  const near = r.filter((x) => Math.abs(x.got[0] - x.want[0]) <= Math.max(50, x.want[0] * 0.25)).length;
  const all = Math.round(100 * (sum(r, (x) => x.got[0]) / sum(r, (x) => x.want[0]) - 1));
  return `| ${label} | ${r.length} | ${before} | ${off.join(', ')}; ${near} near; ${all}% |`;
};
const table = [
  '| photos | n | before: calories, protein, carbohydrate, fat off by; within 25% or 50 kcal; all added up | now |',
  '|---|---|---|---|',
  line('Used to choose between versions', rows.filter((r) => r.set === 'choose'), BEFORE.choose),
  line('**Sealed**', rows.filter((r) => r.set === 'sealed'), BEFORE.sealed),
  line('Both', rows, BEFORE.all),
].join('\n');
console.log(table);
if (process.argv.includes('--report')) {
  writeFileSync(join(root, 'eval/results/EVERYDAY_PHOTOS.md'), `# Photos of daily life, people the camera never saw

Written by \`node eval/everyday-photos.mjs --report\`.

${table}

The truth is one careful look at each photo by Claude, not a scale (see WEIGHED_PLATES.md for that).
"Before" is the camera of 25 December 2026 with 13 MB. The one of 7.5 MB that followed was as good, not
better; what is better now is how the amounts are judged (tools/camera/portions.py). Differences of
two or three points are chance even with this many photos.
`);
}

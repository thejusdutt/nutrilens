/**
 * The library's vitamins and minerals must be what its recipes add up to, over
 * the USDA rows those recipes name. Needs tools/data/sr (npm run fetch-assets).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasSource, loadUsda, KEYS } from '../usda-source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const json = (f) => JSON.parse(readFileSync(join(root, 'app/public/data', f), 'utf8'));

describe.runIf(hasSource())('foods taken from USDA', { timeout: 60000 }, () => {
  it('iron, calcium and zinc of every library dish follow from its recipe', () => {
    const sr = new Map(loadUsda('sr').map((f) => [String(f.id), f.per100g]));
    const { foods } = json('nutrition-library.json');
    const fixes = JSON.parse(readFileSync(join(root, 'tools/data/record-fixes.json'), 'utf8'));
    const corrected = new Set(Object.keys(fixes));
    const bad = [];
    for (const [id, { fix }] of Object.entries(fixes)) if (id.startsWith('lib:')) for (const [k, v] of Object.entries(fix)) if (foods[id.slice(4)].per100g[k] !== v) bad.push(`${id}.${k}`);
    const lines = (file) => readFileSync(join(root, 'tools/data', file), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    const recipes = [...lines('library-recipes.txt').map((l) => l.split(' = ')),
      ...lines('extra-dishes.txt').map((l) => l.split(' | ')).map((f) => [f[0], f[4]])];
    for (const [slug, recipe] of recipes) {
      const parts = recipe.split(' ').map((p) => p.split(':'));
      const total = (k) => parts.reduce((s, [id, g]) => s + (id === 'w' ? 0 : (sr.get(id)[k] ?? 0) * g / 100), 0);
      if (corrected.has(`lib:${slug}`)) continue; // checked against record-fixes.json below
      const f = foods[slug].per100g;
      if (f.kcal < 15) continue; // scaled by weight, not energy
      for (const k of ['iron', 'calcium', 'zinc']) {
        if (f[k] == null) continue;
        const want = total(k) * f.kcal / total('kcal');
        if (Math.abs(f[k] - want) > 0.02 + want * 0.01) bad.push(`${slug}.${k}: ${f[k]} vs ${want.toFixed(2)}`);
      }
    }
    expect(bad, bad.slice(0, 8).join('; ')).toEqual([]);
  });

  it('the wide USDA table is USDA, value for value, with gaps left as gaps', () => {
    const table = json('usda-foods.json');
    expect(table.nutrients).toEqual(KEYS);
    const source = new Map([...loadUsda('fndds'), ...loadUsda('sr')].map((f) => [f.id, f.per100g]));
    const bad = [];
    for (const [name, id, , values] of table.foods) {
      KEYS.forEach((k, i) => { if (values[i] !== (source.get(id)[k] ?? null)) bad.push(`${name}.${k}`); });
    }
    expect(bad).toEqual([]);
    expect(table.foods.length).toBeGreaterThan(11000);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { singular } from '@nutrilens/nutrition-engine';
import { readUsdaTable, scoreName, tidyName } from '../src/usda-table.js';

const table = readUsdaTable(JSON.parse(readFileSync(new URL('../public/data/usda-foods.json', import.meta.url), 'utf8')));
const find = (q) => table.index.map((e) => ({ name: e.name, score: scoreName(e, q.split(' ').map(singular)) }))
  .filter((h) => h.score != null).sort((a, b) => b.score - a.score || a.name.length - b.name.length).map((h) => h.name);

describe('the full USDA table', () => {
  it('reads catalogue names as a person would', () => {
    expect(tidyName('Lentils, NFS')).toBe('Lentils');
    expect(tidyName('Rice, cooked, NS as to fat')).toBe('Rice, cooked, fat not specified');
  });

  it('finds foods by the words cooks use', () => {
    expect(find('besan')[0]).toMatch(/chickpea flour/i);
    expect(find('brinjal').slice(0, 3).join()).toMatch(/Eggplant, raw/);
    expect(find('toor')[0]).toMatch(/pigeon peas/i);
    expect(find('jeera')[0]).toMatch(/cumin seed/i);
    expect(find('atta')[0]).toMatch(/wheat flour, whole/i);
    expect(find('lentils raw')[0]).toMatch(/lentils.*raw/i);
  });

  it('puts the plain food before the elaborate one', () => {
    expect(find('milk')[0]).toBe('Milk');
    expect(find('almonds')[0]).toBe('Almonds');
    expect(find('olive oil')[0]).toMatch(/olive oil|oil, olive/i);
  });

  it('needs every word to match', () => expect(find('lentils xyzzy')).toEqual([]));

  it('leaves a figure USDA does not have out, rather than calling it zero', () => {
    const all = table.index.map((e) => table.get(e.id));
    expect(all.find((f) => f.per100g.vitK === undefined)).toBeTruthy();
    expect(table.get('usda:none')).toBeNull();
    expect(all.every((f) => Object.values(f.per100g).every(Number.isFinite))).toBe(true);
  });
});

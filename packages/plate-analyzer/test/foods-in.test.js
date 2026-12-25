import { describe, expect, it } from 'vitest';
import { foodsIn } from '../src/index.js';

const foods = { idli: { per100g: { kcal: 120 }, prior: { servingG: 120 } }, sambar: { per100g: { kcal: 86 }, prior: { servingG: 150 } }, vada: { per100g: { kcal: 240 }, prior: { servingG: 90 } } };
const byId = (id) => foods[id] ?? null;

describe('foodsIn', () => {
  it('takes an everyday plate as it is, less what the app has no record of', () => {
    expect(foodsIn({ top: [], plate: [{ id: 'idli', prob: 0.9, grams: 80 }, { id: 'unknown', prob: 0.9, grams: 80 }] }, byId)).toEqual([{ id: 'idli', prob: 0.9, grams: 80 }]);
  });

  it('gives one dish its usual serving, more when the photo looks like more', () => {
    const top = [{ id: 'idli', prob: 0.8 }];
    expect(foodsIn({ top, plate: null, seen: null }, byId)).toEqual([{ id: 'idli', prob: 0.8, grams: 120 }]);
    const [big] = foodsIn({ top, plate: null, seen: [600, 16, 118, 4] }, byId);
    expect(big.grams).toBeGreaterThan(150);
    expect(big.grams).toBeLessThan(400);
  });

  it('puts the main dish before its side, and nothing where nothing is known', () => {
    expect(foodsIn({ top: [{ id: 'sambar', prob: 0.4 }, { id: 'idli', prob: 0.3 }, { id: 'vada', prob: 0.25 }], plate: null }, byId)[0].id).toBe('idli');
    expect(foodsIn({ top: [{ id: 'unknown', prob: 1 }], plate: null }, byId)).toEqual([]);
  });
});

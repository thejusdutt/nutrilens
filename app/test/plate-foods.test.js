import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NutritionEngine } from '@nutrilens/nutrition-engine';

const data = (f) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { addWideFoods, food, servingsFor, nutrients, plateFood } = await import('../src/foods.js');
const plate = data('plate-foods.json');

describe('the everyday foods the camera can find', () => {
  addWideFoods(data('nutrition-library.json'), data('usda-foods.json'), plate);
  const core = new NutritionEngine(data('nutrition-db.json'));

  it('all have a record with calories and macros behind them', () => {
    for (const f of plate) {
      const record = food(f.of) ?? core.food(f.of);
      expect(record, f.name).toBeTruthy();
      for (const k of ['kcal', 'protein', 'carbs', 'fat']) expect(record.per100g[k], `${f.name} ${k}`).toBeGreaterThanOrEqual(0);
    }
  });

  it('come in amounts somebody eats: nothing over 800 kcal, and energy that fits the macros', () => {
    for (const f of plate) {
      const { kcal, protein, carbs, fat, alcohol = 0 } = (food(f.of) ?? core.food(f.of)).per100g;
      expect(kcal * f.grams / 100, f.name).toBeLessThan(800);
      // Fibre and organic acids carry less than 4 kcal a gram, so the sum may run a little high.
      if (!/wine|beer|cocktail|tea|coffee|espresso|mustard|lemon|broth|seeds|pickles/i.test(f.name)) expect(Math.abs(protein * 4 + carbs * 4 + fat * 9 + alcohol * 7 - kcal), f.name).toBeLessThan(Math.max(25, kcal * 0.2));
    }
  });

  it('keep their plain name and are counted in what people count', () => {
    const toast = plate.find((f) => f.name === 'Toast');
    const f = food(toast.id);
    expect(f.name).toBe('Toast');
    expect(servingsFor(f)[0]).toEqual({ label: '1 slice', grams: 30 });
    expect(plateFood({ ...toast, of: 'usda:nothing' })).toBeNull();
    void nutrients;
  });
});

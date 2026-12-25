import { describe, expect, it } from 'vitest';
import { amounts, tidy } from '../src/index.js';

describe('amounts', () => {
  const toast = { grams: 30, per100g: [290, 9, 53, 4] };
  const water = { grams: 250, per100g: [0, 0, 0, 0] };
  const oil = { grams: 10, per100g: [884, 0, 0, 100] };
  const held = (foods, hold) => foods.map((f) => ({ ...f, hold }));
  const total = (foods, grams, k) => foods.reduce((s, f, i) => s + f.per100g[k] * grams[i] / 100, 0);

  it('keeps the usual amounts when they add up, or when nothing is known', () => {
    expect(amounts(held([toast, water], 1), [87, 2.7, 15.9, 1.2])[0]).toBeCloseTo(30, 0);
    expect(amounts(held([toast], 1), null)).toEqual([30]);
  });

  it('serves more on a fuller plate, but leaves the water alone', () => {
    const [much, same] = amounts(held([toast, water], 0.2), [348, 11, 64, 5]);
    expect(much).toBeGreaterThan(75); // four times the food
    expect(much).toBeLessThan(120);
    expect(same).toBe(250);
    expect(amounts(held([toast], 1), [348, 11, 64, 5])[0]).toBeLessThan(much); // held on to more firmly
  });

  it('changes the food that explains the difference', () => {
    const foods = [toast, oil]; const rich = amounts(held(foods, 0.2), [260, 3, 16, 21]);
    expect(rich[1] / 10).toBeGreaterThan(rich[0] / 30 * 1.3);
    expect(total(foods, rich, 0)).toBeGreaterThan(210);
  });

  it('never goes beyond a quarter or four times', () => {
    expect(amounts(held([toast], 0.01), [1e5, 1e4, 1e4, 1e4])[0]).toBeCloseTo(120, 5);
    expect(amounts(held([toast], 0.001), [0, 0, 0, 0])[0]).toBeCloseTo(7.5, 5);
  });

  it('rounds to grams nobody would mistake for a measurement', () => {
    expect([3.4, 47, 163].map(tidy)).toEqual([3, 45, 160]);
  });

  it('divides what a scale says over the foods, to the gram', () => {
    const foods = held([toast, oil], 0.2); const g = amounts(foods, [87, 2.7, 15.9, 1.2], 300);
    expect(g[0] + g[1]).toBeCloseTo(300, 6);
    expect(g[0]).toBeGreaterThan(g[1] * 4); // it does not look like a cup of oil
    expect(amounts(held([water], 0.2), null, 180)[0]).toBeCloseTo(180, 6);
  });
});

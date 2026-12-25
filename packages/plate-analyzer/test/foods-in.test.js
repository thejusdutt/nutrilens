import { describe, expect, it } from 'vitest';
import { foodsIn, isDish, mayLieBeside, newBeside, sameFood } from '../src/index.js';

const foods = { idli: { per100g: { kcal: 120 }, prior: { servingG: 120 } }, sambar: { per100g: { kcal: 86 }, prior: { servingG: 150 } }, vada: { per100g: { kcal: 240 }, prior: { servingG: 90 } } };
const byId = (id) => foods[id] ?? null;

describe('foodsIn', () => {
  it('gives every food on a plate an amount, less what the app has no record of', () => {
    const plate = [{ id: 'idli', prob: 0.9 }, { id: 'unknown', prob: 0.9 }];
    expect(foodsIn({ top: [], plate, seen: null }, byId)).toEqual([{ id: 'idli', prob: 0.9, grams: 120 }]);
  });

  it('starts from what this person usually has, and stays closer to it', () => {
    const result = { top: [], plate: [{ id: 'idli', prob: 0.9 }], seen: [600, 16, 118, 4] };
    const own = (id) => (id === 'idli' ? 200 : null);
    expect(foodsIn({ ...result, seen: null }, byId, own)[0].grams).toBe(200);
    expect(foodsIn(result, byId, own)[0].grams).toBeLessThan(foodsIn(result, byId)[0].grams);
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

  it('lists what lies beside a dish, but not the dish under another name', () => {
    const named = { dosa: { name: 'Masala dosa', per100g: { kcal: 180 } }, 'cam:dosa': { name: 'Dosa', per100g: { kcal: 163 } }, 'cam:coconut-chutney': { name: 'Coconut chutney', per100g: { kcal: 227 }, prior: { servingG: 40 } } };
    const result = { top: [{ id: 'dosa', prob: 0.9 }], plate: null, beside: [{ id: 'cam:dosa', prob: 0.9 }, { id: 'cam:coconut-chutney', prob: 0.6 }], seen: null };
    expect(foodsIn(result, (id) => named[id] ?? null).map((f) => f.id)).toEqual(['dosa', 'cam:coconut-chutney']);
    expect([sameFood('Rice, fried', 'Fried rice'), sameFood('Tomato', 'Tomato soup'), sameFood('White rice', 'Fried rice'), sameFood('Chips', 'French fries')]).toEqual([true, true, false, true]);
  });

  it('does not list the dish again as a plain food', () => {
    const may = (dish, food) => mayLieBeside(dish, `cam:${food}`);
    expect([may('Fried rice', 'white-rice'), may('Masala Chai', 'tea-with-milk'), may('Jalebi', 'spaghetti'), may('Naan', 'chapati'), may('Cream of broccoli soup', 'broccoli'), may('Hamburger', 'green-salad')]).toEqual([false, false, false, false, false, false]);
    expect([may('Rajma', 'white-rice'), may('Dosa (plain)', 'coconut-chutney'), may('Hamburger', 'chips'), may('Pancakes', 'blueberries'), may('Fried rice', 'fried-egg')]).toEqual([true, true, true, true, true]);
  });

  it('lists one chutney of a colour', () => {
    const food = (id) => ({ name: id.replace(/^cam:/, '').replaceAll('-', ' ') });
    const found = ['cam:tomato-chutney', 'cam:peanut-chutney', 'cam:coconut-chutney', 'cam:pizza', 'cam:tomato-chutney'].map((id) => ({ id }));
    expect(newBeside([{ id: 'dosa' }], found, food).map((f) => f.id)).toEqual(['cam:tomato-chutney', 'cam:coconut-chutney']);
  });

  it('doubts a list that cannot be what the plate looks like, when a dish can', () => {
    const named = { 'cam:green-salad': { name: 'Green salad', per100g: { kcal: 20 }, prior: { servingG: 80 } }, caesar: { name: 'Caesar salad', per100g: { kcal: 160, protein: 8, carbs: 6, fat: 12 }, prior: { servingG: 220 } } };
    const result = (kcal) => ({ top: [], plate: [{ id: 'cam:green-salad', prob: 0.8 }], dish: { id: 'caesar', prob: 0.6 }, seen: [kcal, kcal / 20, kcal / 25, kcal / 13] });
    expect(foodsIn(result(340), (id) => named[id] ?? null).map((f) => f.id)).toEqual(['caesar']);
    expect(foodsIn(result(20), (id) => named[id] ?? null).map((f) => f.id)).toEqual(['cam:green-salad']);
  });

  it('takes a plain food that is a dish as well for the dish', () => {
    const named = { 'cam:dosa': { name: 'Dosa', per100g: { kcal: 163 }, prior: { servingG: 110 } }, dosa: { name: 'Dosa (plain)', per100g: { kcal: 163 }, prior: { servingG: 120 } } };
    const items = foodsIn({ top: [{ id: 'cam:dosa', prob: 0.9 }, { id: 'dosa', prob: 0.3 }], plate: [{ id: 'cam:dosa', prob: 0.9 }], seen: null }, (id) => named[id] ?? null);
    expect(items.map((f) => f.id)).toEqual(['dosa']);
    expect([isDish(items), isDish([{ id: 'cam:dosa' }]), isDish([{ id: 'cam:toast' }]), isDish([])]).toEqual([true, true, false, false]);
  });
});

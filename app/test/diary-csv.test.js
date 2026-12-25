import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mergeDiaries, parseDiaryCSV, readTable, toDiaryCSV } from '../src/diary-csv.js';

const meta = JSON.parse(readFileSync(new URL('../public/data/nutrition-db.json', import.meta.url), 'utf8')).nutrients;
const at = (d, h, m, s = 0) => new Date(2026, 11, d, h, m, s).getTime();
const food = (over = {}) => ({
  date: '2026-12-24', slot: 'breakfast', foodId: 'idli', foodName: 'Idli', brand: undefined, servingLabel: '1 idli', servingGrams: 39, servings: 3,
  grams: 117, kcal: 140, nutrients: { kcal: 140.4, protein: 4.6, carbs: 28.08, fat: 0.47, iron: 1.03 }, source: 'search', thumb: null, ts: at(24, 8, 5, 9), ...over,
});
const state = () => ({
  stores: {
    history: [food(), food({ foodName: 'Café Crème, “ಕಾಫಿ”\nlarge', foodId: 'my:7', brand: 'A "good" one; really', slot: 'snacks', ts: at(24, 17, 0) }),
      food({ foodName: '=HYPERLINK("x")', foodId: undefined, servingLabel: 'quick add', servingGrams: 0, servings: 1, grams: 0, nutrients: { kcal: 320 }, kcal: 320, source: 'quick', date: '2026-12-23', ts: at(23, 21, 30) })],
    day: [{ date: '2026-12-24', water: 5, exerciseKcal: 0, weightKg: 71.4, note: 'Tired, but fine.', completed: true, steps: 8421 }],
    foods: [{ id: 7, name: 'Café Crème', brand: null, per100g: { kcal: 45.123456, protein: 1.98765 }, portions: [['1 cup', 200], ['100 g', 100]], prior: { servingG: 200 } }],
    meals: [{ id: 2, kind: 'recipe', name: 'Dal', servings: 4, items: [{ id: 'my:7', name: 'Café Crème', grams: 50, nutrients: { kcal: 22.5 } }] }],
    exercise: [{ date: '2026-12-24', activityId: 'run-10', name: 'Running', type: 'cardio', met: 9.8, minutes: 30, kcalGross: 343, kcal: 308, kcalSource: 'met', ts: at(24, 6, 30) }],
    measurements: [{ date: '2026-12-24', weightKg: 71.4, waistCm: 82 }],
    products: [],
  },
  preferences: { profile: '{"age":41,"mealNames":{"lunch":"Midday"}}', theme: 'dark', plateCm: null },
});

describe('the diary file', () => {
  const csv = toDiaryCSV(state(), meta);
  const back = parseDiaryCSV(csv, meta);

  it('gives back everything it was given', () => {
    const want = state().stores;
    const byTime = (a, b) => a.ts - b.ts;
    expect(back.stores.history.sort(byTime)).toEqual(want.history.sort(byTime).map((e) => ({ ...e, nutrients: { ...e.nutrients, kcal: e.kcal } })));
    for (const s of ['day', 'foods', 'meals', 'exercise', 'measurements']) expect(back.stores[s]).toEqual(want[s]);
    expect(back.preferences).toEqual({ profile: state().preferences.profile, theme: 'dark' });
    expect(back.skipped).toEqual([]);
  });

  it('writes the same file again from what it read', () => {
    expect(toDiaryCSV(back, meta)).toBe(csv);
  });

  it('has a row for each day with its calories', () => {
    const { rows } = readTable(csv);
    const kcal = rows[0].indexOf(`${meta.kcal.name} (${meta.kcal.unit})`);
    const days = rows.filter((r) => r[2] === 'Day').map((r) => [r[0], r[kcal]]);
    expect(days).toEqual([['2026-12-23', '320'], ['2026-12-24', '280']]);
  });

  it('never lets a food name run as a formula in a spreadsheet', () => {
    expect(csv).toContain('"\'=HYPERLINK(""x"")"');
    expect(readTable(csv).rows.flat().filter((c) => /^[=@+]/.test(c))).toEqual([]);
  });

  it('takes a figure changed in the spreadsheet as the truth', () => {
    const { rows } = readTable(csv);
    const kcal = rows[0].indexOf(`${meta.kcal.name} (${meta.kcal.unit})`);
    const quote = (c) => `"${c.replaceAll('"', '""')}"`;
    const changed = rows.map((r) => r.map((c, i) => (i !== kcal ? c : r[4] === 'Idli' ? '150' : r[2] === 'My food' ? '60' : c)));
    const s = parseDiaryCSV(changed.map((r) => r.map(quote).join(',')).join('\n'), meta).stores;
    expect(s.history.find((e) => e.foodName === 'Idli').kcal).toBe(150);
    expect(s.foods[0].per100g).toEqual({ kcal: 60, protein: 1.98765 });
  });

  it('reads the file as European Excel saves it: semicolons, commas, day first', () => {
    const { rows } = readTable(csv);
    const euro = rows.map((r, n) => r.map((c, i) => {
      if (n && i === 0 && c) return c.split('-').reverse().join('/');
      return `"${(n && i > 5 && /^\d+\.\d+$/.test(c) ? c.replace('.', ',') : c).replaceAll('"', '""')}"`;
    }).join(';')).join('\r\n');
    const s = parseDiaryCSV(euro, meta).stores;
    expect(s.history.map((e) => e.date).sort()).toEqual(['2026-12-23', '2026-12-24', '2026-12-24']);
    expect(s.history.find((e) => e.foodName === 'Idli').nutrients.fat).toBe(0.47);
  });
});

describe('files from elsewhere', () => {
  it('reads another tracker by its column names', () => {
    const s = parseDiaryCSV('Date,Meal,Calories,Fat (g),Protein (g),Carbohydrates (g)\n2026-01-02,Breakfast,"1,240",40,30,55\n2026-01-02,Snack,90,1,2,3\n', meta).stores;
    expect(s.history.map((e) => [e.date, e.slot, e.kcal, e.nutrients.protein])).toEqual([['2026-01-02', 'breakfast', 1240, 30], ['2026-01-02', 'snacks', 90, 2]]);
  });

  it('says what is wrong in words, and keeps the rows that are fine', () => {
    expect(() => parseDiaryCSV('a,b\n1,2', meta)).toThrow(/not a diary/);
    expect(() => parseDiaryCSV('', meta)).toThrow(/empty/);
    const r = parseDiaryCSV('Date,Food,kcal\n2026-02-30,Egg,70\n2026-02-03,Egg,70', meta);
    expect(r.stores.history).toHaveLength(1);
    expect(r.skipped).toEqual([{ line: 2, why: '“2026-02-30” is not a date' }]);
  });
});

describe('putting two diaries together', () => {
  it('changes nothing when it is the same diary', () => {
    const mine = { ...state().stores };
    // Meals are logged at any fraction of a second.
    for (const [i, e] of [...mine.history, ...mine.exercise].entries()) e.ts += [900, 499, 501, 999][i % 4];
    const merged = mergeDiaries(mine, parseDiaryCSV(toDiaryCSV({ stores: mine }, meta), meta).stores);
    for (const s of Object.keys(mine)) expect(merged[s]).toHaveLength(mine[s].length);
  });

  it('adds what is new and keeps their foods apart from ours', () => {
    const mine = { history: [], day: [{ date: '2026-12-24', water: 2, steps: 0, note: '' }], foods: [{ id: 7, name: 'My soup', per100g: { kcal: 30 } }], meals: [], exercise: [], measurements: [], products: [] };
    const merged = mergeDiaries(mine, state().stores);
    expect(merged.foods.map((f) => [f.id, f.name])).toEqual([[7, 'My soup'], [8, 'Café Crème']]);
    expect(merged.history.find((e) => e.foodName.startsWith('Café')).foodId).toBe('my:8');
    expect(merged.meals[0].items[0].id).toBe('my:8');
    expect(merged.day[0]).toMatchObject({ water: 2, steps: 8421, note: 'Tired, but fine.' });
  });
});

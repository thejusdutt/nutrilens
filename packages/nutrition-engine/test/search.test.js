import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NutritionEngine } from '../src/index.js';

const db = JSON.parse(readFileSync(new URL('../../../app/public/data/nutrition-db.json', import.meta.url), 'utf8'));
const engine = new NutritionEngine(db);
const first = (q) => engine.search(q, 3)[0]?.name;

describe('searching the shipped foods for the plain thing', () => {
  it.each([
    ['egg', 'Boiled egg'], ['eggs', 'Boiled egg'], ['rice', 'Steamed rice'], ['yogurt', 'Yogurt (curd)'], ['strawberries', 'Strawberries'],
    ['strawberry', 'Strawberries'], ['pancake', 'Pancakes'], ['toast', 'Toast'], ['dal', 'Dal'], ['pizza', 'Pizza'], ['banana', 'Banana'],
  ])('%s → %s', (q, name) => expect(first(q)).toBe(name));
});

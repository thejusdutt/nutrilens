import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { singular } from '@nutrilens/nutrition-engine';
import { orderServings, parseQuantity } from '../src/quantity.js';

const db = JSON.parse(readFileSync(new URL('../public/data/nutrition-db.json', import.meta.url), 'utf8')).foods;
const first = (id) => orderServings(db[id].portions, { servingG: db[id].prior.servingG, name: db[id].name })[0][0];

describe('parseQuantity', () => {
  it.each([
    ['2 eggs', { food: 'eggs', count: 2, grams: null }],
    ['half avocado', { food: 'avocado', count: 0.5, grams: null }],
    ['150g chicken breast', { food: 'chicken breast', count: null, grams: 150 }],
    ['150 g rice', { food: 'rice', count: null, grams: 150 }],
    ['0.5 kg potato', { food: 'potato', count: null, grams: 500 }],
    ['200 rice', { food: 'rice', count: null, grams: 200 }],
    ['1,5 banana', { food: 'banana', count: 1.5, grams: null }],
  ])('%s', (query, want) => expect(parseQuantity(query)).toEqual(want));

  it.each(['2% milk', '7up', 'banana', 'dal makhani', 'aloo gobi', '2'])('leaves "%s" alone', (q) => {
    expect(parseQuantity(q)).toEqual({ food: q, count: null, grams: null });
  });
});

describe('orderServings', () => {
  it('starts with what a person would call a serving', () => {
    expect(first('banana')).toBe('1 banana');
    expect(first('fried-egg')).toBe('1 egg');
    expect(first('coffee')).toBe('1 cup (8 fl oz)');
    expect(first('apple')).toMatch(/medium|small/);
    expect(first('dosa')).toMatch(/medium|large/);
  });

  it('never starts any food at an inch, an ounce or a pack while there is something better', () => {
    const bad = Object.keys(db).filter((id) => db[id].portions.length && /inch|fl oz\b(?!\))|package/i.test(first(id))
      && db[id].portions.some(([l]) => !/inch|fl oz|package|container|pot|box|pouch|bag|oz/i.test(l)));
    expect(bad).toEqual([]);
  });

  it('needs no typical serving', () => {
    expect(orderServings([['1 cubic inch', 3], ['1 cup', 40], ['1 medium or regular slice', 28]], { name: 'Bread, white' })[0][0]).toMatch(/medium/);
    expect(orderServings([['1 cup', 245], ['1 egg', 50]], { name: 'Egg, whole, raw' })[0][0]).toBe('1 egg');
  });
});

it('singular', () => {
  expect(['eggs', 'potatoes', 'berries', 'radishes', 'hummus', 'swiss', 'rice'].map(singular)).toEqual(['egg', 'potato', 'berry', 'radish', 'hummus', 'swiss', 'rice']);
});

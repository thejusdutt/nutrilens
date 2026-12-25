import { describe, expect, it } from 'vitest';
import { FoodRecognizer, PlateHead } from '../src/index.js';

/** Two inputs; three foods; one hidden unit that carries the calories. */
function head(over = {}) {
  const meta = {
    inputs: 2, scale: 1, hidden: 1, minProb: 0.3, minBeside: 0.4, second: 0.5, most: 6, floor: 1, everyday: [-1, 1, 0, 0],
    foods: [{ id: 'toast', kind: 0, grams: 30, per100g: [290, 9, 53, 4] }, { id: 'water', kind: 1, grams: 250, per100g: [0, 0, 0, 0] }, { id: 'ham', kind: 2, grams: 40, per100g: [110, 18, 2, 4] }], ...over,
  };
  // scale and bias: foods, hidden, the four, everyday
  const floats = new Float32Array([0.1, 0.1, 0.1, 0, 0, 0, 0.1, 0, 0.1, 0.1, 0.1, 0.1, 0, 0, 0, 0, 0.1, 0]);
  const ints = new Int8Array([50, 0, 0, 50, -50, 0, 10, 0, 100, 40, 60, 0, 20, 0]); // input → foods, hidden; hidden → the four; input → everyday
  const buffer = new Uint8Array(floats.byteLength + ints.byteLength);
  buffer.set(new Uint8Array(floats.buffer)); buffer.set(new Uint8Array(ints.buffer), floats.byteLength);
  return new PlateHead(meta, buffer.buffer);
}

describe('PlateHead', () => {
  it('reads which foods are there and what they come to, from its file', () => {
    const { foods, seen } = head().read(new Float32Array([0.5, 0.1]));
    expect(foods.map((f) => f.id)).toEqual(['toast', 'water', 'ham']);
    expect(foods[0].prob).toBeCloseTo(1 / (1 + Math.exp(-2.5)), 5);
    expect(seen[0]).toBeCloseTo(Math.exp(5) - 1, 1); // hidden 0.5 × 10 × 0.1 = 0.5; × 100 × 0.1 = 5
    expect(seen[3]).toBe(0);
  });

  it('leans to a plate of plain things when they fit better than any dish', () => {
    const x = new Float32Array([0.5, 0.1]);
    expect(head().read(x, 0.05).everyday).toBeGreaterThan(0.99); // ln(19) + 2.5 + 1
    expect(head().read(x, 0.99).everyday).toBeLessThan(0.3);
  });

  it('lists what it is fairly sure of, at most so many, and at least its best guess', () => {
    const list = (probs, over) => head(over).list({ foods: Object.entries(probs).map(([id, prob]) => ({ id, prob })) }).map((f) => f.id);
    expect(list({ toast: 0.9, ham: 0.2 })).toEqual(['toast']);
    expect(list({ toast: 0.9, ham: 0.8 }, { most: 1 })).toEqual(['toast']);
    expect(list({ toast: 0.1, ham: 0.05 })).toEqual(['toast']);
  });

  it('takes one of two foods that are each other’s alternative, unless sure of both', () => {
    const h = head({ foods: [{ id: 'toast', kind: 0, grams: 30, per100g: [290, 9, 53, 4] }, { id: 'white bread', kind: 0, grams: 40, per100g: [270, 9, 49, 3] }, { id: 'ham', kind: 2, grams: 40, per100g: [110, 18, 2, 4] }] });
    const serve = (toast, bread) => h.list({ foods: [{ id: 'toast', prob: toast }, { id: 'white bread', prob: bread }, { id: 'ham', prob: 0.01 }] });
    expect(serve(0.45, 0.4).map((f) => f.id)).toEqual(['toast']);
    expect(serve(0.45, 0.4)[0].prob).toBeCloseTo(1 - 0.55 * 0.6, 6); // some bread
    expect(serve(0.9, 0.6).map((f) => f.id)).toEqual(['toast', 'white bread']);
  });

  it('refuses a file that does not fit its description', () => {
    expect(() => head({ inputs: 3 })).toThrow(/does not match/);
  });
});

describe('a photo of plain things', () => {
  const vocab = [{ id: 'kaya-toast', name: 'Kaya toast' }, { id: 'hands', name: 'hands', nonFood: true }];
  const recognizer = (dishProb, everyday) => {
    const zeroShot = { classify: async () => ({ probs: Float32Array.from([0.9, 0.1]), embedding: new Float32Array(2), features: new Float32Array(2) }) };
    const dishes = { inputs: 2, name: () => [{ id: 'kaya-toast', prob: dishProb }] };
    const h = head();
    h.read = () => ({ foods: [{ id: 'toast', prob: 0.8 }, { id: 'water', prob: 0.7 }, { id: 'ham', prob: 0.1 }], seen: [88, 3, 16, 1], everyday });
    return new FoodRecognizer(zeroShot, vocab, dishes, h);
  };

  it('lists what is there', async () => {
    const r = await recognizer(0.6, 0.9).recognize({}, { whole: true });
    expect(r.plate.map((f) => f.id)).toEqual(['toast', 'water']);
    expect(r.top.map((f) => f.id)).toEqual(['toast', 'water', 'ham', 'kaya-toast']);
  });

  it('stays with the dish when it is one', async () => {
    const r = await recognizer(0.6, 0.2).recognize({}, { whole: true });
    expect(r.plate).toBeNull();
    expect(r.top[0].id).toBe('kaya-toast');
    expect(r.beside.map((f) => f.id)).toEqual(['toast', 'water']); // what lies beside it
    expect(r.seen[0]).toBe(88);
  });

  it('does not overrule a dish that both other heads recognise', async () => {
    // A dosa, to a list of foods learned in Europe, is a crêpe.
    expect((await recognizer(0.95, 0.76).recognize({}, { whole: true })).plate).toBeNull();
    expect((await recognizer(0.95, 0.95).recognize({}, { whole: true })).plate).not.toBeNull();
  });

  it('is only asked about whole photos', async () => {
    expect((await recognizer(0.6, 0.9).recognize({})).plate).toBeNull();
  });
});

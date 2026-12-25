import { describe, expect, it } from 'vitest';
import { FoodRecognizer, PlateHead, amounts, tidy } from '../src/index.js';

/** Two inputs; three foods; one hidden unit that carries the calories. */
function head(over = {}) {
  const meta = {
    inputs: 2, scale: 1, hidden: 1, minProb: 0.3, second: 0.5, most: 6, hold: 1, floor: 1, everyday: [-1, 1, 0, 0],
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
    const list = (probs, over) => head(over).serve({ foods: Object.entries(probs).map(([id, prob]) => ({ id, prob })), seen: null }).map((f) => f.id);
    expect(list({ toast: 0.9, ham: 0.2 })).toEqual(['toast']);
    expect(list({ toast: 0.9, ham: 0.8 }, { most: 1 })).toEqual(['toast']);
    expect(list({ toast: 0.1, ham: 0.05 })).toEqual(['toast']);
  });

  it('takes one of two foods that are each other’s alternative, unless sure of both', () => {
    const h = head({ foods: [{ id: 'toast', kind: 0, grams: 30, per100g: [290, 9, 53, 4] }, { id: 'white bread', kind: 0, grams: 40, per100g: [270, 9, 49, 3] }, { id: 'ham', kind: 2, grams: 40, per100g: [110, 18, 2, 4] }] });
    const serve = (toast, bread) => h.serve({ foods: [{ id: 'toast', prob: toast }, { id: 'white bread', prob: bread }, { id: 'ham', prob: 0.01 }], seen: null });
    expect(serve(0.45, 0.4).map((f) => f.id)).toEqual(['toast']);
    expect(serve(0.45, 0.4)[0].prob).toBeCloseTo(1 - 0.55 * 0.6, 6); // some bread
    expect(serve(0.9, 0.6).map((f) => f.id)).toEqual(['toast', 'white bread']);
  });

  it('refuses a file that does not fit its description', () => {
    expect(() => head({ inputs: 3 })).toThrow(/does not match/);
  });
});

describe('amounts', () => {
  const toast = { grams: 30, per100g: [290, 9, 53, 4] };
  const water = { grams: 250, per100g: [0, 0, 0, 0] };
  const oil = { grams: 10, per100g: [884, 0, 0, 100] };
  const total = (foods, grams, k) => foods.reduce((s, f, i) => s + f.per100g[k] * grams[i] / 100, 0);

  it('keeps the usual amounts when they add up, or when nothing is known', () => {
    expect(amounts([toast, water], [87, 2.7, 15.9, 1.2], 1)[0]).toBeCloseTo(30, 0);
    expect(amounts([toast], null, 1)).toEqual([30]);
  });

  it('serves more on a fuller plate, but leaves the water alone', () => {
    const [much, same] = amounts([toast, water], [348, 11, 64, 5], 0.2);
    expect(much).toBeGreaterThan(75); // four times the food
    expect(much).toBeLessThan(120);
    expect(same).toBe(250);
    expect(amounts([toast], [348, 11, 64, 5], 1)[0]).toBeLessThan(much); // held on to more firmly
  });

  it('changes the food that explains the difference', () => {
    const foods = [toast, oil]; const rich = amounts(foods, [260, 3, 16, 21], 0.2);
    expect(rich[1] / 10).toBeGreaterThan(rich[0] / 30 * 1.3);
    expect(total(foods, rich, 0)).toBeGreaterThan(210);
  });

  it('never goes beyond a quarter or four times', () => {
    expect(amounts([toast], [1e5, 1e4, 1e4, 1e4], 0.01)[0]).toBeCloseTo(120, 5);
    expect(amounts([toast], [0, 0, 0, 0], 0.001)[0]).toBeCloseTo(7.5, 5);
  });

  it('rounds to grams nobody would mistake for a measurement', () => {
    expect([3.4, 47, 163].map(tidy)).toEqual([3, 45, 160]);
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
    expect(r.seen[0]).toBe(88);
  });

  it('is only asked about whole photos', async () => {
    expect((await recognizer(0.6, 0.9).recognize({})).plate).toBeNull();
  });
});

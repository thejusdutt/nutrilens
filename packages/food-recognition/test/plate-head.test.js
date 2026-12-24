import { describe, expect, it } from 'vitest';
import { PlateHead, howMuch, tidy } from '../src/plate-head.js';

/** Two inputs; three foods; one hidden unit that carries the calories. */
function head(over = {}) {
  const meta = {
    inputs: 2, scale: 1, hidden: 1, minProb: 0.3, most: 6, pull: 0.5,
    foods: [{ id: 'toast', grams: 30, kcal: 88 }, { id: 'water', grams: 250, kcal: 0 }, { id: 'ham', grams: 40, kcal: 40 }], ...over,
  };
  const floats = new Float32Array([0.1, 0.1, 0.1, 0, 0, 0, 0.1, 0, 0.1, 0]); // food scale, bias; hidden scale, bias; out scale, bias
  const ints = new Int8Array([50, 0, 0, 50, -50, 0, 10, 0, 100]); // food rows; input → hidden; hidden → kcal
  const buffer = new Uint8Array(floats.byteLength + ints.byteLength);
  buffer.set(new Uint8Array(floats.buffer)); buffer.set(new Uint8Array(ints.buffer), floats.byteLength);
  return new PlateHead(meta, buffer.buffer);
}

describe('PlateHead', () => {
  it('reads which foods are there and how many calories, from its file', () => {
    const { foods, kcal } = head().read(new Float32Array([0.5, 0.1]));
    expect(foods.map((f) => f.id)).toEqual(['toast', 'water', 'ham']);
    expect(foods[0].prob).toBeCloseTo(1 / (1 + Math.exp(-2.5)), 5);
    expect(kcal).toBeCloseTo(Math.exp(5), 1); // hidden 0.5 × 10 × 0.1 = 0.5; × 100 × 0.1 = 5
  });

  it('lists only what it is fairly sure of, at most so many', () => {
    const h = head();
    expect(h.serve({ foods: [{ id: 'toast', prob: 0.9 }, { id: 'ham', prob: 0.2 }], kcal: 88 }).map((f) => f.id)).toEqual(['toast']);
    expect(head({ most: 1 }).serve({ foods: [{ id: 'toast', prob: 0.9 }, { id: 'ham', prob: 0.8 }], kcal: 88 })).toHaveLength(1);
  });

  it('makes a helping larger when the plate looks fuller, but leaves the water alone', () => {
    const [toast, water] = head().serve({ foods: [{ id: 'toast', prob: 0.9 }, { id: 'water', prob: 0.9 }], kcal: 382 });
    expect(toast.grams).toBe(60); // four times the calories, pulled half the way
    expect(water.grams).toBe(250);
  });

  it('refuses a file that does not fit its description', () => {
    expect(() => head({ inputs: 3 })).toThrow(/does not match/);
  });

  it('never goes beyond a third or three times, nor guesses from nothing', () => {
    expect([howMuch(100, 100000, 0.5), howMuch(1000, 1, 1), howMuch(0, 500, 0.5), howMuch(100, 0, 0.5)]).toEqual([3, 1 / 3, 1, 1]);
    expect([3.4, 47, 163].map(tidy)).toEqual([3, 45, 160]);
  });
});

import { describe, expect, it } from 'vitest';
import { DishHead } from '../src/index.js';

/** Two foods over a 2-number embedding and one Food-101 class. */
function head({ weight = 0.5 } = {}) {
  const buffer = new ArrayBuffer(2 * 8 + 2 * 3);
  new Float32Array(buffer, 0, 2).set([0.01, 0.01]);
  new Float32Array(buffer, 8, 2).set([0, 0]);
  new Int8Array(buffer, 16).set([100, 0, 0, 0, 100, 0]);
  return new DishHead({
    foods: ['dosa', 'lib:banh-beo'], inputs: 3, embeddingScale: 10, floor: -12, weight, temperature: 1,
  }, buffer);
}
const swin = new Float32Array([1]);

describe('DishHead', () => {
  it('gives probabilities that follow the embedding', () => {
    const p = head().probs(new Float32Array([1, 0]), swin);
    expect(p[0] + p[1]).toBeCloseTo(1, 6);
    expect(p[0]).toBeGreaterThan(0.99);
    expect(head().probs(new Float32Array([0, 1]), swin)[1]).toBeGreaterThan(0.99);
  });

  it('mixes with the other heads over everything either can name', () => {
    const mixed = head().mix(new Float32Array([0.2, 0.8]), [{ id: 'dosa', prob: 0.6 }, { id: 'pizza', prob: 0.4 }]);
    const p = Object.fromEntries(mixed.map((m) => [m.id, m.prob]));
    expect(p.dosa).toBeCloseTo(0.4, 6);
    expect(p['lib:banh-beo']).toBeCloseTo(0.4, 6);
    expect(p.pizza).toBeCloseTo(0.2, 6);
  });

  it('refuses weights that are not the ones described', () => {
    expect(() => new DishHead({ foods: ['a'], inputs: 3 }, new ArrayBuffer(4))).toThrow(/does not match/);
  });
});

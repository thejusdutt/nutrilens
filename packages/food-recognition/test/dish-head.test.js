import { describe, expect, it } from 'vitest';
import { DishHead } from '../src/index.js';

/** Two foods over a 2-number embedding and one Food-101 class; gate shut unless asked. */
function head(meta = {}) {
  const buffer = new ArrayBuffer(2 * 8 + 2 * 3);
  new Float32Array(buffer, 0, 2).set([0.01, 0.01]);
  new Int8Array(buffer, 16).set([100, 0, 0, 0, 100, 0]);
  return new DishHead({
    foods: ['dosa', 'lib:banh-beo'], inputs: 3, embeddingScale: 10, floor: -12, trust: 1, temperature: 1, gate: [0, 0, -50], ...meta,
  }, buffer);
}
const swin = new Float32Array([1]);
const probs = (list) => Object.fromEntries(list.map((m) => [m.id, m.prob]));

describe('DishHead', () => {
  it('names foods the other heads have never heard of', () => {
    const p = probs(head().name(new Float32Array([0, 1]), swin, [{ id: 'dosa', prob: 0 }]));
    expect(p['lib:banh-beo']).toBeGreaterThan(0.99);
    expect(p.dosa + p['lib:banh-beo']).toBeCloseTo(1, 6);
  });

  it('starts from what the other heads think of a food', () => {
    const undecided = new Float32Array([Math.SQRT1_2, Math.SQRT1_2]);
    const without = probs(head().name(undecided, swin, [{ id: 'dosa', prob: 0 }]));
    const backed = probs(head().name(undecided, swin, [{ id: 'dosa', prob: 0.9 }]));
    expect(without.dosa).toBeCloseTo(0.5, 5);
    expect(backed.dosa).toBeGreaterThan(0.99);
  });

  it('leaves foods it was not taught to the other heads, by the gate', () => {
    const others = [{ id: 'dosa', prob: 0.1 }, { id: 'shakshuka', prob: 0.6 }, { id: 'pita', prob: 0.3 }];
    const open = head({ gate: [0, 0, 0] }).name(new Float32Array([1, 0]), swin, others); // half each
    const p = probs(open);
    expect(p.shakshuka).toBeCloseTo(0.5 * 0.6 / 0.9, 6);
    expect(p.pita).toBeCloseTo(0.5 * 0.3 / 0.9, 6);
    expect(open.reduce((s, o) => s + o.prob, 0)).toBeCloseTo(1, 6);
    expect(probs(head().name(new Float32Array([1, 0]), swin, others)).shakshuka).toBeLessThan(1e-6);
  });

  it('refuses weights that are not the ones described', () => {
    expect(() => new DishHead({ foods: ['a'], inputs: 3 }, new ArrayBuffer(4))).toThrow(/does not match/);
  });
});

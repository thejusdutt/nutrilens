import { describe, expect, it } from 'vitest';
import { DishHead } from '../src/index.js';

/** Two foods over two features; gate shut unless asked. */
function head(meta = {}) {
  const buffer = new ArrayBuffer(2 * 8 + 4);
  new Float32Array(buffer, 0, 4).set([0.01, 0.01, 0, 0]); // scales, biases
  new Int8Array(buffer, 16).set([100, 0, 0, 100]);
  return new DishHead({ foods: ['dosa', 'lib:banh-beo'], inputs: 2, scale: 10, temperature: 1, gate: [0, 0, -50], ...meta }, buffer);
}
const probs = (list) => Object.fromEntries(list.map((m) => [m.id, m.prob]));

describe('DishHead', () => {
  it('names foods the zero-shot head has never heard of', () => {
    const list = head().name(new Float32Array([0, 1]), [{ id: 'dosa', prob: 0 }]);
    expect(list[0].id).toBe('lib:banh-beo');
    expect(list[0].prob).toBeGreaterThan(0.99);
    expect(list[0].prob + list[1].prob).toBeCloseTo(1, 6);
  });

  it('leaves foods it was not taught to the zero-shot head, by the gate', () => {
    const others = [{ id: 'dosa', prob: 0.1 }, { id: 'shakshuka', prob: 0.6 }, { id: 'pita', prob: 0.3 }];
    const open = head({ gate: [0, 0, 0] }).name(new Float32Array([1, 0]), others); // half each
    const p = probs(open);
    expect(p.shakshuka).toBeCloseTo(0.5 * 0.6 / 0.9, 6);
    expect(p.pita).toBeCloseTo(0.5 * 0.3 / 0.9, 6);
    expect(open.reduce((s, o) => s + o.prob, 0)).toBeCloseTo(1, 6);
    expect(probs(head().name(new Float32Array([1, 0]), others)).shakshuka).toBeLessThan(1e-6);
  });

  it('refuses weights that are not the ones described', () => {
    expect(() => new DishHead({ foods: ['a'], inputs: 3 }, new ArrayBuffer(4))).toThrow(/does not match/);
  });
});

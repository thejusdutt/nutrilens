import { describe, expect, it } from 'vitest';
import { DishHead } from '../src/index.js';

/** Two foods over a 2-number embedding, one idle hidden unit; gate shut unless asked. */
function head({ hiddenBias = -1, ...meta } = {}) {
  const buffer = new ArrayBuffer((2 + 6) * 4 + 2 + 2 + 4);
  // hidden scale, hidden bias, food scales, direct scales, biases
  new Float32Array(buffer, 0, 8).set([1, hiddenBias, 1, 1, 0.01, 0.01, 0, 0]);
  // input→hidden, hidden→food (raises the second food), input→food
  new Int8Array(buffer, 32).set([0, 0, 0, 5, 100, 0, 0, 100]);
  return new DishHead({
    foods: ['dosa', 'lib:banh-beo'], inputs: 2, hidden: 1, embeddingScale: 10, trust: 1, temperature: 1, gate: [0, 0, -50], ...meta,
  }, buffer);
}
const probs = (list) => Object.fromEntries(list.map((m) => [m.id, m.prob]));

describe('DishHead', () => {
  it('names foods the zero-shot head has never heard of', () => {
    const p = probs(head().name(new Float32Array([0, 1]), [{ id: 'dosa', prob: 0 }]));
    expect(p['lib:banh-beo']).toBeGreaterThan(0.99);
    expect(p.dosa + p['lib:banh-beo']).toBeCloseTo(1, 6);
  });

  it('adds what its hidden layer has to say', () => {
    const undecided = new Float32Array([Math.SQRT1_2, Math.SQRT1_2]);
    expect(probs(head({ hiddenBias: 1 }).name(undecided, []))['lib:banh-beo']).toBeGreaterThan(0.99);
    expect(probs(head({ hiddenBias: -1 }).name(undecided, []))['lib:banh-beo']).toBeCloseTo(0.5, 5);
  });

  it('starts from what the zero-shot head thinks of a food', () => {
    const undecided = new Float32Array([Math.SQRT1_2, Math.SQRT1_2]);
    const without = probs(head().name(undecided, [{ id: 'dosa', prob: 0 }]));
    const backed = probs(head().name(undecided, [{ id: 'dosa', prob: 0.9 }]));
    expect(without.dosa).toBeCloseTo(0.5, 5);
    expect(backed.dosa).toBeGreaterThan(0.99);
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
    expect(() => new DishHead({ foods: ['a'], inputs: 3, hidden: 1 }, new ArrayBuffer(4))).toThrow(/does not match/);
  });
});

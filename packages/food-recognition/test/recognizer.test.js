import { describe, it, expect } from 'vitest';
import { FoodRecognizer, ZeroShotFoodClassifier, softmax } from '../src/index.js';

const vocab = [{ id: 'pizza', name: 'Pizza' }, { id: 'biryani', name: 'Biryani' }, { id: 'nf-person', name: 'a person', nonFood: true }];
const seeing = (...probs) => new FoodRecognizer({ classify: async () => ({ probs: Float32Array.from(probs), embedding: new Float32Array(2), features: null }) }, vocab);

describe('softmax', () => {
  it('sums to 1, keeps the order and survives large numbers', () => {
    const p = softmax(Float32Array.from([1, 2, 1000]));
    expect(p[0] + p[1] + p[2]).toBeCloseTo(1, 5);
    expect(p[2]).toBeGreaterThan(p[1]);
  });
});

describe('FoodRecognizer without its heads', () => {
  it('names foods only, as shares of the food', async () => {
    const r = await seeing(0.2, 0.6, 0.2).recognize({});
    expect(r.top.map((t) => t.id)).toEqual(['biryani', 'pizza']);
    expect(r.top[0].prob).toBeCloseTo(0.75, 5);
    expect(r.isFood).toBe(true);
  });

  it('says so when it is not food', async () => {
    expect((await seeing(0.1, 0.2, 0.7).recognize({})).isFood).toBe(false);
  });
});

describe('ZeroShotFoodClassifier probe blend', () => {
  // Two labels. The zero-shot head slightly prefers `zero-shot-fave`; the probe
  // is certain of `probe-fave`. Whether the probe gets to flip the answer is
  // exactly the trusted/whole decision under test.
  const labels = ['zero-shot-fave', 'probe-fave'];
  const dim = 2;
  // Text embeddings: label 0 aligns with the (fixed) image embedding, label 1 does not.
  const matrix = Float32Array.from([1, 0, 0, 1]);
  // Probe: strong weight on label 1, so it argmaxes to `probe-fave`.
  const probe = {
    classes: ['zero-shot-fave', 'probe-fave'],
    weights: Float32Array.from([0, 0, 0, 10]),
    bias: Float32Array.from([0, 0]),
    index: new Map([['zero-shot-fave', 0], ['probe-fave', 1]]),
  };

  /** Build a classifier with a stubbed embed() — no ONNX session needed. */
  function make(probeExtra) {
    const zs = new ZeroShotFoodClassifier(
      null, null, { labels, matrix, dim, logitScale: 10 }, { probe: { ...probe, ...probeExtra }, probeAlpha: 0.8 },
    );
    // Image embedding leans slightly toward label 0 — a near-tie the confident
    // probe can flip, which is the only case where trusting it changes anything
    // (the blend lifts a trusted label, it does not suppress the rest).
    zs.embed = async () => ({ embedding: Float32Array.from([0.72, 0.70]), features: null });
    return zs;
  }

  it('does not let a whole-only class override zero-shot on a region crop', async () => {
    const zs = make({ trusted: new Set(), trustedWhole: new Set(['probe-fave']) });
    const r = await zs.classify({}, { whole: false });
    expect(r.top[0].label).toBe('zero-shot-fave');
  });

  it('lets a whole-trusted class win on a whole photo', async () => {
    const zs = make({ trusted: new Set(), trustedWhole: new Set(['probe-fave']) });
    const r = await zs.classify({}, { whole: true });
    expect(r.top[0].label).toBe('probe-fave');
  });

  it('a crop-trusted class wins in both contexts', async () => {
    const zs = make({ trusted: new Set(['probe-fave']), trustedWhole: new Set(['probe-fave']) });
    expect((await zs.classify({}, { whole: false })).top[0].label).toBe('probe-fave');
    expect((await zs.classify({}, { whole: true })).top[0].label).toBe('probe-fave');
  });

  it('falls back to trusted when no whole list is present', async () => {
    // Older probe.json without trustedWhole must behave exactly as before.
    const zs = make({ trusted: new Set(['probe-fave']), trustedWhole: null });
    expect((await zs.classify({}, { whole: true })).top[0].label).toBe('probe-fave');
  });
});

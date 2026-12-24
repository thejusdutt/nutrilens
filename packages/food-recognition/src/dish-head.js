/**
 * Names the dish in a whole photograph, from a vocabulary learned on photographs.
 *
 * The other two heads each have a blind spot. The Food-101 classifier knows 101
 * dishes and calls everything else by the nearest of them; the zero-shot head
 * knows any dish by its name alone, which is little to go on for "banh beo". This
 * is one linear layer over what both already compute, trained on labelled photos
 * of about 500 dishes, so it costs no extra model run.
 *
 * For whole photographs only: it has never seen a crop of a side bowl.
 *
 * File format (tools/train-dish-head.py): `dishes.json` holds
 * { foods, inputs, embeddingScale, floor, weight, temperature }, `dishes.bin` one
 * float32 scale and one float32 bias per food, then foods × inputs int8 weights.
 */
export class DishHead {
  /**
   * @param {{foods:string[], inputs:number, embeddingScale:number, floor:number, weight:number, temperature:number}} meta
   * @param {ArrayBuffer} buffer
   */
  constructor(meta, buffer) {
    const n = meta.foods.length;
    if (buffer.byteLength !== n * 8 + n * meta.inputs) throw new Error('dish head does not match its description');
    Object.assign(this, meta);
    this.scales = new Float32Array(buffer, 0, n);
    this.bias = new Float32Array(buffer, n * 4, n);
    this.weights = new Int8Array(buffer, n * 8, n * meta.inputs);
  }

  /**
   * @param {Float32Array} embedding L2-normalised image embedding
   * @param {Float32Array} swinProbs Food-101 probabilities
   * @returns {Float32Array} probability per entry of `foods`
   */
  probs(embedding, swinProbs) {
    const x = new Float32Array(this.inputs);
    for (let i = 0; i < embedding.length; i++) x[i] = embedding[i] * this.embeddingScale;
    // Log-probabilities, floored and brought to the same size as the embedding.
    for (let i = 0; i < swinProbs.length; i++) {
      x[embedding.length + i] = Math.max(Math.log(swinProbs[i] + 1e-9), this.floor) / 6 + 1;
    }
    const logits = new Float32Array(this.foods.length);
    let max = -Infinity;
    for (let f = 0; f < logits.length; f++) {
      let s = 0;
      const row = f * this.inputs;
      for (let i = 0; i < x.length; i++) s += this.weights[row + i] * x[i];
      logits[f] = (s * this.scales[f] + this.bias[f]) / this.temperature;
      if (logits[f] > max) max = logits[f];
    }
    let sum = 0;
    for (let f = 0; f < logits.length; f++) { logits[f] = Math.exp(logits[f] - max); sum += logits[f]; }
    for (let f = 0; f < logits.length; f++) logits[f] /= sum;
    return logits;
  }

  /**
   * Mix this head's opinion with the other heads' over everything either can name.
   * @param {Float32Array} probs from {@link DishHead#probs}
   * @param {{id:string, prob:number}[]} others the fused opinion of the other heads
   * @returns {{id:string, prob:number}[]} the eight most likely foods, best first
   */
  mix(probs, others) {
    const total = new Map();
    this.foods.forEach((id, i) => total.set(id, this.weight * probs[i]));
    for (const { id, prob } of others) total.set(id, (total.get(id) ?? 0) + (1 - this.weight) * prob);
    return [...total].map(([id, prob]) => ({ id, prob })).sort((a, b) => b.prob - a.prob).slice(0, 8);
  }
}

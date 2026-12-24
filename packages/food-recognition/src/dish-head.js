/**
 * Names the dish in a whole photograph, from a vocabulary learned on photographs.
 *
 * The other two heads each have a blind spot. The Food-101 classifier knows 101
 * dishes and calls everything else by the nearest of them; the zero-shot head
 * knows any dish by its name alone, which is little to go on for "banh beo". This
 * is one linear layer over what both already compute, trained on labelled photos
 * of several hundred foods to correct their joint opinion, so it costs no extra
 * model run and starts from what they already do well.
 *
 * Foods it had no photos of stay with the older heads: a small gate, learned by
 * hiding known foods from training, decides how much of the answer is theirs.
 *
 * For whole photographs only: it has never seen a crop of a side bowl.
 *
 * File format (tools/dish-head/train.py): `dishes.json` holds
 * { foods, inputs, embeddingScale, floor, trust, temperature, gate }, `dishes.bin`
 * one float32 scale and one float32 bias per food, then foods × inputs int8 weights.
 */
const logit = (p) => { const c = Math.min(1 - 1e-4, Math.max(1e-4, p)); return Math.log(c / (1 - c)); };

export class DishHead {
  /**
   * @param {{foods:string[], inputs:number, embeddingScale:number, floor:number, trust:number, temperature:number, gate:number[]}} meta
   * @param {ArrayBuffer} buffer
   */
  constructor(meta, buffer) {
    const n = meta.foods.length;
    if (buffer.byteLength !== n * 8 + n * meta.inputs) throw new Error('dish head does not match its description');
    Object.assign(this, meta);
    this.scales = new Float32Array(buffer, 0, n);
    this.bias = new Float32Array(buffer, n * 4, n);
    this.weights = new Int8Array(buffer, n * 8, n * meta.inputs);
    this.known = new Set(meta.foods);
  }

  /**
   * @param {Float32Array} embedding L2-normalised image embedding
   * @param {Float32Array} swinProbs Food-101 probabilities
   * @param {{id:string, prob:number}[]} others what the other heads make of the photo, every food they can name
   * @returns {{id:string, prob:number}[]} every food any head can name, most likely first
   */
  name(embedding, swinProbs, others) {
    const x = new Float32Array(this.inputs);
    for (let i = 0; i < embedding.length; i++) x[i] = embedding[i] * this.embeddingScale;
    // Log-probabilities, floored and brought to the same size as the embedding.
    for (let i = 0; i < swinProbs.length; i++) {
      x[embedding.length + i] = Math.max(Math.log(swinProbs[i]), this.floor) / 6 + 1;
    }
    const opinion = new Map(others.map((o) => [o.id, o.prob]));
    const scores = this.foods.map((id, f) => {
      let s = 0;
      const row = f * this.inputs;
      for (let i = 0; i < x.length; i++) s += this.weights[row + i] * x[i];
      // Start from the older heads' opinion of this food; a new food has none.
      const start = opinion.has(id) ? this.trust * Math.log(opinion.get(id) / 1e-5 + 1) : 0;
      return (s * this.scales[f] + this.bias[f] + start) / this.temperature;
    });
    const max = Math.max(...scores);
    const exp = scores.map((s) => Math.exp(s - max));
    const sum = exp.reduce((a, b) => a + b, 0);

    const untaught = others.filter((o) => !this.known.has(o.id));
    const outside = untaught.reduce((s, o) => s + o.prob, 0);
    const [a, b, c] = this.gate;
    const share = 1 / (1 + Math.exp(-(a * logit(outside) + b * logit(1 / sum) + c)));
    return [
      ...this.foods.map((id, f) => ({ id, prob: (1 - share) * exp[f] / sum })),
      ...untaught.map((o) => ({ id: o.id, prob: share * o.prob / Math.max(outside, 1e-9) })),
    ].sort((p, q) => q.prob - p.prob);
  }
}

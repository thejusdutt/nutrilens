const dot = (weights, from, x) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += weights[from + i] * x[i];
  return s;
};
const logit = (p) => { const c = Math.min(1 - 1e-4, Math.max(1e-4, p)); return Math.log(c / (1 - c)); };

/**
 * Names the dish in a whole photograph, from a vocabulary learned on photographs.
 *
 * The zero-shot head knows a dish by its name alone, which is little to go on for
 * "banh beo". This is a small network (one hidden layer beside a direct linear
 * path) over the image embedding that head already computes, trained on labelled
 * photos of several hundred foods to correct its opinion, so it costs no extra model
 * run and starts from what is already good.
 *
 * Foods it had no photos of stay with the zero-shot head: a small gate, learned by
 * hiding known foods from training, decides how much of the answer is theirs.
 *
 * For whole photographs only: it has never seen a crop of a side bowl.
 *
 * File format (tools/dish-head/train.py): `dishes.json` holds
 * { foods, inputs, hidden, embeddingScale, trust, temperature, gate }. `dishes.bin`
 * holds, for d inputs, h hidden units and n foods, float32 scale[h], bias[h],
 * scale[n], scale[n], bias[n], then the int8 weights input→hidden [h × d],
 * hidden→food [n × h] and input→food [n × d], one row per output.
 */
export class DishHead {
  /**
   * @param {{foods:string[], inputs:number, hidden:number, embeddingScale:number, trust:number, temperature:number, gate:number[]}} meta
   * @param {ArrayBuffer} buffer
   */
  constructor(meta, buffer) {
    const n = meta.foods.length;
    const { inputs: d, hidden: h } = meta;
    if (buffer.byteLength !== (2 * h + 3 * n) * 4 + h * d + n * h + n * d) throw new Error('dish head does not match its description');
    Object.assign(this, meta);
    let at = 0;
    const floats = (count) => { at += count * 4; return new Float32Array(buffer, at - count * 4, count); };
    const ints = (count) => { at += count; return new Int8Array(buffer, at - count, count); };
    this.hiddenScale = floats(h); this.hiddenBias = floats(h);
    this.foodScale = floats(n); this.directScale = floats(n); this.bias = floats(n);
    this.toHidden = ints(h * d); this.toFood = ints(n * h); this.direct = ints(n * d);
    this.known = new Set(meta.foods);
  }

  /**
   * @param {Float32Array} embedding L2-normalised image embedding
   * @param {{id:string, prob:number}[]} others what the zero-shot head makes of the photo, every food it can name
   * @returns {{id:string, prob:number}[]} every food either head can name, most likely first
   */
  name(embedding, others) {
    const x = new Float32Array(this.inputs);
    for (let i = 0; i < embedding.length; i++) x[i] = embedding[i] * this.embeddingScale;
    const active = new Float32Array(this.hidden);
    for (let u = 0; u < active.length; u++) active[u] = Math.max(0, dot(this.toHidden, u * x.length, x) * this.hiddenScale[u] + this.hiddenBias[u]);
    const opinion = new Map(others.map((o) => [o.id, o.prob]));
    const scores = this.foods.map((id, f) => {
      // Start from the zero-shot opinion of this food; a new food has none.
      const start = opinion.has(id) ? this.trust * Math.log(opinion.get(id) / 1e-5 + 1) : 0;
      const score = dot(this.toFood, f * active.length, active) * this.foodScale[f]
        + dot(this.direct, f * x.length, x) * this.directScale[f] + this.bias[f];
      return (score + start) / this.temperature;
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

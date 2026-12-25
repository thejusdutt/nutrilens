import { eightBits, logit } from './layer.js';

/**
 * Names the dish in a whole photograph, from a vocabulary learned on photographs.
 *
 * The zero-shot head knows a dish by its name alone, which is little to go on for
 * "banh beo". This is one layer over the features the model has already computed,
 * learned together with them on labelled photos of several hundred foods.
 *
 * Foods it had no photos of stay with the zero-shot head: a small gate, learned by
 * hiding known foods from training, decides how much of the answer is theirs.
 *
 * For whole photographs only: it has never seen a crop of a side bowl.
 *
 * File format (tools/camera/heads.py): `dishes.json` holds
 * { foods, inputs, scale, temperature, gate }. `dishes.bin` holds, for d inputs and n
 * foods, float32 scale[n], bias[n], then the int8 weights [n × d], one row per food.
 */
export class DishHead {
  /**
   * @param {{foods:string[], inputs:number, scale:number, temperature:number, gate:number[]}} meta
   * @param {ArrayBuffer} buffer
   */
  constructor(meta, buffer) {
    const n = meta.foods.length;
    if (buffer.byteLength !== n * (8 + meta.inputs)) throw new Error('dish head does not match its description');
    Object.assign(this, meta);
    this.layer = eightBits(new Float32Array(buffer, 0, n), new Float32Array(buffer, n * 4, n), new Int8Array(buffer, n * 8));
    this.known = new Set(meta.foods);
  }

  /**
   * @param {Float32Array} features what the recognition model saw
   * @param {{id:string, prob:number}[]} others what the zero-shot head makes of the photo, every food it can name
   * @returns {{id:string, prob:number}[]} every food either head can name, most likely first
   */
  name(features, others) {
    const scores = this.layer(Float32Array.from(features, (v) => v * this.scale)).map((s) => s / this.temperature);
    const max = scores.reduce((m, s) => Math.max(m, s), -Infinity);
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

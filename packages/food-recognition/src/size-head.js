import { eightBits } from './layer.js';

/**
 * How much there is on the whole photo: calories, protein, carbohydrate and fat, in one judgement
 * of the plate as a whole. The plate analyzer fits the amounts of the foods to it.
 *
 * It needs two looks: at the middle of the photo, as every other head has it, and at all of it
 * squeezed into a square, because the ends of a long photo hold food too. What it says it
 * learned from a reader too large to ship, which compares a plate with 2,250 that were judged
 * one by one and 700 that were weighed (tools/camera/portions.py).
 *
 * File format: `size.json` holds { inputs, hidden, scale, floor }; `size.bin` holds, for d inputs
 * and h hidden units, float32 scale[h], bias[h], scale[4], bias[4], then int8 weights
 * input→hidden [h × d] and hidden→the four [4 × h].
 */
export class SizeHead {
  constructor(meta, buffer) {
    const { inputs: d, hidden: h } = meta;
    if (buffer.byteLength !== (2 * h + 8) * 4 + h * d + 4 * h) throw new Error('size head does not match its description');
    Object.assign(this, meta);
    let at = 0;
    const floats = (k) => { at += k * 4; return new Float32Array(buffer, at - k * 4, k); };
    const [hs, hb, os, ob] = [h, h, 4, 4].map(floats);
    this.toHidden = eightBits(hs, hb, new Int8Array(buffer, at, h * d));
    this.toFour = eightBits(os, ob, new Int8Array(buffer, at + h * d, 4 * h));
  }

  /**
   * @param {Float32Array} middle features of the middle of the photo
   * @param {Float32Array} whole features of all of it, squeezed
   * @returns {number[]} calories, and grams of protein, carbohydrate and fat
   */
  read(middle, whole) {
    const both = middle.map((v, i) => v + whole[i]);
    const length = Math.sqrt(both.reduce((s, v) => s + v * v, 0)) || 1;
    const hidden = this.toHidden(both.map((v) => v / length * this.scale)).map((v) => Math.max(0, v));
    return Array.from(this.toFour(hidden), (v) => Math.max(0, Math.exp(v) - this.floor));
  }
}

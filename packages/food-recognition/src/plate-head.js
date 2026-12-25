import { amounts, tidy } from './amounts.js';
import { eightBits, logit } from './layer.js';

/**
 * Everything on an everyday plate, from one look.
 *
 * Two opinions about the same photo, both small layers over features the recognition
 * model has already computed. One says which of 291 plain foods are there: it learned
 * from food diaries with every item named. The other says how many calories, how much
 * protein, carbohydrate and fat the whole photo holds: it learned from plates weighed on
 * a scale and from photos of daily life looked at one by one. `amounts` fits the first to
 * the second.
 *
 * File format (tools/camera/heads.py): `plate.json` holds { inputs, scale, hidden,
 * foods: [{ id, kind, grams, per100g: [kcal, protein, carbs, fat] }], minProb, second, most,
 * hold, floor, everyday: [4] }. `plate.bin` holds, for d inputs, n foods and h hidden units, float32
 * scale[n], bias[n], scale[h], bias[h], scale[4], bias[4], scale[1], bias[1], then int8
 * weights input→food [n × d], input→hidden [h × d], hidden→the four [4 × h],
 * input→everyday [d].
 */
export class PlateHead {
  constructor(meta, buffer) {
    const { inputs: d, hidden: h } = meta; const n = meta.foods.length;
    if (buffer.byteLength !== (2 * n + 2 * h + 10) * 4 + n * d + h * d + 4 * h + d) throw new Error('plate head does not match its description');
    Object.assign(this, meta);
    this.byId = new Map(meta.foods.map((f) => [f.id, f]));
    let at = 0;
    const floats = (k) => { at += k * 4; return new Float32Array(buffer, at - k * 4, k); };
    const ints = (k) => { at += k; return new Int8Array(buffer, at - k, k); };
    const sides = [n, h, 4, 1].map((k) => [floats(k), floats(k)]);
    [this.toFood, this.toHidden, this.toSeen, this.toEveryday] = [n * d, h * d, 4 * h, d].map((k, i) => eightBits(...sides[i], ints(k)));
  }

  /**
   * @param {Float32Array} features what the recognition model saw
   * @param {number} [dishProb] how sure the dish head is of its first answer
   * @returns {{foods:{id:string, prob:number}[], seen:number[], everyday:number}} every food, likeliest
   *   first; calories, protein, carbohydrate and fat of the whole photo; and how likely this is a plate of plain things
   *   rather than one dish with a name
   */
  read(features, dishProb = 0.5) {
    const x = Float32Array.from(features, (v) => v * this.scale);
    const there = this.toFood(x);
    const foods = this.foods.map(({ id }, i) => ({ id, prob: 1 / (1 + Math.exp(-there[i])) }));
    foods.sort((a, b) => b.prob - a.prob);
    // The look of the photo, and how well either opinion fits it.
    const signs = [logit(dishProb), logit(foods[0].prob), logit(foods[1].prob), Math.log(foods.reduce((s, f) => s + f.prob, 0.05))];
    const lean = this.toEveryday(x)[0] + signs.reduce((s, v, i) => s + v * this.everyday[i], 0);
    const seen = Array.from(this.toSeen(this.toHidden(x).map((v) => Math.max(0, v))), (v) => Math.max(0, Math.exp(v) - this.floor));
    return { foods, seen, everyday: 1 / (1 + Math.exp(-lean)) };
  }

  /**
   * The foods worth listing, each with an amount.
   * @returns {{id:string, prob:number, grams:number}[]}
   */
  serve({ foods, seen }) {
    const there = this.#listed(foods);
    const grams = amounts(there.map((f) => this.byId.get(f.id)), seen, this.hold);
    return there.map((f, i) => ({ ...f, grams: tidy(grams[i]) }));
  }

  /**
   * A slice may be toast or white bread, not both: of foods that are each other's
   * alternative, the likeliest stands for all, and is as likely as any of them being there.
   */
  #listed(foods) {
    const none = new Map(); // kind → the chance that nothing of the kind is there
    for (const f of foods) { const { kind } = this.byId.get(f.id); none.set(kind, (none.get(kind) ?? 1) * (1 - f.prob)); }
    const first = new Set();
    const list = [];
    for (const f of foods) {
      const { kind } = this.byId.get(f.id);
      if (!first.has(kind)) { first.add(kind); list.push({ id: f.id, prob: 1 - none.get(kind) }); } else if (f.prob >= this.second) list.push(f);
    }
    // One food at the least: someone took a photo of something.
    return list.sort((a, b) => b.prob - a.prob).slice(0, this.most).filter((f, i) => !i || f.prob >= this.minProb);
  }
}

const logit = (p) => { const c = Math.min(1 - 1e-4, Math.max(1e-4, p)); return Math.log(c / (1 - c)); };
/** One sum of int8 weights × x, at row `r`. */
const row = (weights, r, x) => {
  let s = 0;
  const from = r * x.length;
  for (let i = 0; i < x.length; i++) s += weights[from + i] * x[i];
  return s;
};

/**
 * Everything on an everyday plate, from one look.
 *
 * Two opinions about the same photo, both small layers over features the recognition
 * model has already computed. One says which of 283 plain foods are there: it learned
 * from the photos of a food diary with every item named. The other says how many
 * calories the plate holds: it learned from plates weighed on a scale.
 *
 * A photo has no ruler in it, so neither is trusted alone. The foods come in the
 * amounts people usually eat, and the calorie sense pulls them all up or down part of
 * the way (`pull`), never beyond a third or three times. On photos of daily life the
 * two together are off by much less than either (eval/results/DAILY_PHOTOS.md).
 *
 * File format (tools/camera/heads.py): `plate.json` holds { inputs, scale, hidden,
 * foods: [{ id, grams, kcal }], minProb, most, pull, everyday: [4] }, where kcal is that of
 * the usual grams. `plate.bin` holds, for d inputs, n foods and h hidden units, float32
 * scale[n], bias[n], scale[h], bias[h], then scale and bias of the calories and of
 * "everyday", then int8 weights input→food [n × d], input→hidden [h × d],
 * hidden→calories [h], input→everyday [d].
 */
export class PlateHead {
  constructor(meta, buffer) {
    const { inputs: d, hidden: h } = meta; const n = meta.foods.length;
    if (buffer.byteLength !== (2 * n + 2 * h + 4) * 4 + n * d + h * d + h + d) throw new Error('plate head does not match its description');
    Object.assign(this, meta);
    this.byId = new Map(meta.foods.map((f) => [f.id, f]));
    let at = 0;
    const floats = (k) => { at += k * 4; return new Float32Array(buffer, at - k * 4, k); };
    const ints = (k) => { at += k; return new Int8Array(buffer, at - k, k); };
    this.foodScale = floats(n); this.foodBias = floats(n);
    this.hiddenScale = floats(h); this.hiddenBias = floats(h);
    this.outScale = floats(1); this.outBias = floats(1);
    this.everydayScale = floats(1); this.everydayBias = floats(1);
    this.toFood = ints(n * d); this.toHidden = ints(h * d); this.toKcal = ints(h); this.toEveryday = ints(d);
  }

  /**
   * @param {Float32Array} features what the recognition model saw
   * @param {number} [dishProb] how sure the dish head is of its first answer
   * @returns {{foods:{id:string, prob:number}[], kcal:number, everyday:number}} every food, likeliest
   *   first; the calories of the whole plate; and how likely this is a plate of plain things
   *   rather than one dish with a name
   */
  read(features, dishProb = 0.5) {
    const x = Float32Array.from(features, (v) => v * this.scale);
    const foods = this.foods.map(({ id }, i) => ({ id, prob: 1 / (1 + Math.exp(-(row(this.toFood, i, x) * this.foodScale[i] + this.foodBias[i]))) }));
    const active = Float32Array.from(this.hiddenBias, (b, u) => Math.max(0, row(this.toHidden, u, x) * this.hiddenScale[u] + b));
    foods.sort((a, b) => b.prob - a.prob);
    // The look of the photo, and how well either opinion fits it.
    const signs = [logit(dishProb), logit(foods[0].prob), logit(foods[1].prob), Math.log(foods.reduce((s, f) => s + f.prob, 0.05))];
    const lean = row(this.toEveryday, 0, x) * this.everydayScale[0] + this.everydayBias[0] + signs.reduce((s, v, i) => s + v * this.everyday[i], 0);
    return { foods, kcal: Math.exp(row(this.toKcal, 0, active) * this.outScale[0] + this.outBias[0]), everyday: 1 / (1 + Math.exp(-lean)) };
  }

  /**
   * The foods worth listing, each with an amount.
   * @returns {{id:string, prob:number, grams:number}[]}
   */
  serve({ foods, kcal }) {
    const there = foods.filter((f) => f.prob >= this.minProb).slice(0, this.most);
    const usual = there.reduce((s, f) => s + this.byId.get(f.id).kcal, 0);
    const size = howMuch(usual, kcal, this.pull);
    return there.map(({ id, prob }) => {
      const f = this.byId.get(id);
      // Calories say nothing about how much water or tea there is.
      return { id, prob, grams: tidy(f.grams * (f.kcal < 5 ? 1 : size)) };
    });
  }
}

/** How much larger or smaller than usual a helping is, when `seen` calories are expected and `usual` are ordinary. */
export function howMuch(usual, seen, pull) {
  if (!(usual >= 8) || !(seen > 0)) return 1;
  return Math.min(3, Math.max(1 / 3, ((seen + 10) / (usual + 10)) ** pull));
}

/** Grams nobody would mistake for a measurement. */
export const tidy = (g) => (g < 20 ? Math.max(1, Math.round(g)) : g < 100 ? Math.round(g / 5) * 5 : Math.round(g / 10) * 10);

/**
 * @typedef {Object} VocabEntry
 * @property {string} id        food id, e.g. "biryani"
 * @property {string} name      e.g. "Biryani"
 * @property {boolean} [nonFood] a label for what is not food ("a person", "an empty plate", …)
 */

/** Above this share for the labels that are not food, the photo is not of food. */
const NOT_FOOD = 0.42;

/**
 * One model, read three ways:
 *   zero-shot   every food in the vocabulary by its name alone, and "this is not food"
 *   dish head   559 dishes learned from photos; what it was never shown stays with zero-shot
 *   plate head  the plain things on an everyday plate, and how much there is in all
 */
export class FoodRecognizer {
  /**
   * @param {import('./zero-shot.js').ZeroShotFoodClassifier} zeroShot
   * @param {VocabEntry[]} vocab in the order of the zero-shot labels
   * @param {import('./dish-head.js').DishHead|null} [dishHead]
   * @param {import('./plate-head.js').PlateHead|null} [plateHead]
   */
  constructor(zeroShot, vocab, dishHead = null, plateHead = null) {
    Object.assign(this, { zeroShot, vocab, dishHead, plateHead });
  }

  /**
   * @param {{data:Uint8ClampedArray,width:number,height:number}} img
   * @param {{whole?:boolean}} [opts] `whole: true` when `img` is an entire photograph (or
   *   what is under a finger) and not a tile searched for a side dish: the heads learned
   *   from whole photographs, and some probe classes are only sound on them.
   * @returns {Promise<{top:{id:string, name?:string, prob:number}[], isFood:boolean,
   *   plate:{id:string, prob:number, grams:number}[]|null, kcal:number|null, ms:number}>}
   *   `plate`: when it is an everyday plate, the foods on it with an amount each; `kcal`:
   *   how many calories the whole photo looks like, for scaling a single dish
   */
  async recognize(img, { whole = false } = {}) {
    const start = performance.now();
    const seen = await this.zeroShot.classify(img, { whole });
    let foods = 0; let rest = 0;
    this.vocab.forEach((v, i) => { if (v.nonFood) rest += seen.probs[i]; else foods += seen.probs[i]; });
    const all = this.vocab.map((v, i) => ({ id: v.id, name: v.name, prob: seen.probs[i] / Math.max(foods, 1e-9), nonFood: v.nonFood })).filter((v) => !v.nonFood)
      .sort((a, b) => b.prob - a.prob);
    const result = { top: all.slice(0, 8), isFood: rest < NOT_FOOD, plate: null, kcal: null };
    if (whole && this.dishHead) {
      result.top = this.dishHead.name(seen.features, all).slice(0, 8);
      if (this.plateHead) this.#lookForPlainThings(result, seen.features);
    }
    return { ...result, ms: performance.now() - start };
  }

  /** Toast and a glass of milk is not a dish: list what is there instead of naming it. */
  #lookForPlainThings(result, features) {
    const plate = this.plateHead.read(features, result.top[0].prob);
    result.kcal = plate.kcal;
    const there = this.plateHead.serve(plate);
    if (plate.everyday < 0.5 || !there.length) return;
    result.plate = there;
    result.isFood = true;
    // For a single food these are what it is, then what else it might be.
    const others = plate.foods.filter((f) => f.id !== there[0].id).slice(0, 3);
    result.top = [there[0], ...others, ...result.top.slice(0, 2)];
  }
}

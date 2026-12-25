/**
 * @typedef {Object} VocabEntry
 * @property {string} id        food id, e.g. "biryani"
 * @property {string} name      e.g. "Biryani"
 * @property {boolean} [nonFood] a label for what is not food ("a person", "an empty plate", …)
 */

/** A dish keeps its name when both heads that know dishes agree this much, unless the photo is this plainly a plate. */
const SURELY_A_DISH = 0.8;
const SURELY_PLAIN = 0.85;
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
   * @param {import('./close-head.js').CloseHead|null} [closeHead]
   * @param {import('./size-head.js').SizeHead|null} [sizeHead]
   */
  constructor(zeroShot, vocab, dishHead = null, plateHead = null, closeHead = null, sizeHead = null) {
    Object.assign(this, { zeroShot, vocab, dishHead, plateHead, closeHead, sizeHead });
  }

  /**
   * @param {{data:Uint8ClampedArray,width:number,height:number}} img
   * @param {{whole?:boolean}} [opts] `whole: true` when `img` is an entire photograph (or
   *   what is under a finger) and not a tile searched for a side dish: the heads learned
   *   from whole photographs, and some probe classes are only sound on them.
   * @returns {Promise<{top:{id:string, name?:string, prob:number}[], isFood:boolean,
   *   plate:{id:string, prob:number}[]|null, dish:{id:string, prob:number}|null, beside:{id:string, prob:number}[], seen:number[]|null, ms:number}>}
   *   `plate`: when it is an everyday plate, the foods on it, and `dish`, what it would
   *   be if it were a dish; `beside`: what lies beside a dish; `seen`: calories, protein, carbohydrate and fat the whole photo looks like, for sizing a dish
   */
  async recognize(img, { whole = false } = {}) {
    const start = performance.now();
    const seen = await this.zeroShot.classify(img, { whole });
    let foods = 0; let rest = 0;
    this.vocab.forEach((v, i) => { if (v.nonFood) rest += seen.probs[i]; else foods += seen.probs[i]; });
    const all = this.vocab.map((v, i) => ({ id: v.id, name: v.name, prob: seen.probs[i] / Math.max(foods, 1e-9), nonFood: v.nonFood })).filter((v) => !v.nonFood)
      .sort((a, b) => b.prob - a.prob);
    const result = { top: all.slice(0, 8), isFood: rest < NOT_FOOD, plate: null, dish: null, beside: [], seen: null };
    if (whole && this.dishHead) {
      result.top = this.dishHead.name(seen.features, all).slice(0, 8);
      if (this.sizeHead) result.seen = this.sizeHead.read(seen.features, (await this.zeroShot.embed(img, { all: true })).features);
      if (this.plateHead) this.#lookForPlainThings(result, seen.features, new Map(all.map((a) => [a.id, a.prob])));
    }
    return { ...result, ms: performance.now() - start };
  }

  /**
   * What lies around a dish, from closer looks at pieces of the photo.
   * @param {{data:Uint8ClampedArray,width:number,height:number}} img the whole photo
   * @param {string} dish its name
   * @returns {Promise<{id:string, prob:number}[]>} likeliest first
   */
  async lookAround(img, dish) {
    if (!this.closeHead) return [];
    const others = this.plateHead ? (features) => this.plateHead.beside(this.plateHead.read(features)) : undefined;
    return this.closeHead.lookAround(img, dish, async (piece) => (await this.zeroShot.embed(piece)).features, others);
  }

  /**
   * Toast and a glass of milk is not a dish: list what is there instead of naming it. A dish
   * keeps its name, and what lies beside it is listed with it: chutney, rice, fries.
   */
  #lookForPlainThings(result, features, named) {
    const [dish] = result.top;
    const plate = this.plateHead.read(features, dish.prob);
    // The list of plain foods was learned on fewer kitchens than the dishes were. Where the dish
    // head is sure, and the name alone says the same, it is a dish: which of the first two (dosa
    // or masala dosa) may still be open.
    const two = result.top.slice(0, 2);
    const same = two.reduce((s, d) => s + (named.get(d.id) ?? 0), 0);
    const sure = plate.everyday < SURELY_PLAIN && two.reduce((s, d) => s + d.prob, 0) * same >= SURELY_A_DISH;
    if (plate.everyday < 0.5 || sure) { result.beside = this.plateHead.beside(plate); return; }
    const there = this.plateHead.list(plate);
    result.plate = there;
    result.dish = dish;
    result.isFood = true;
    // For a single food these are what it is, then what else it might be.
    const others = plate.foods.filter((f) => f.id !== there[0].id).slice(0, 3);
    result.top = [there[0], ...others, ...result.top.slice(0, 2)];
  }
}

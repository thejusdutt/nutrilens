import { softmax } from './swin-classifier.js';

/**
 * @typedef {Object} VocabEntry
 * @property {string} id        Canonical food id (kebab-case), e.g. "biryani"
 * @property {string} name      Display name, e.g. "Biryani"
 * @property {number|null} f101 Index into the Food-101 classifier's label space, or null if out-of-set
 * @property {boolean} [nonFood] True for non-food probe labels ("a person", "an empty plate", ...)
 */

/**
 * Fuses the closed-set (Swin/Food-101) and open-vocabulary (CLIP zero-shot)
 * heads into a single calibrated distribution over the canonical vocabulary,
 * with non-food rejection.
 *
 * Fusion rule (log-linear, standard late fusion):
 *   in-set labels:  score = wSwin·log p_swin + (1−wSwin)·log p_zs
 *   OOV labels:     score = log p_zs + oovBias
 * followed by a softmax over the union. `wSwin` adapts to the closed-set
 * head's own confidence: when Swin is unsure (its max prob is low, typical
 * for foods outside Food-101) the zero-shot head dominates.
 */
export class FusionScorer {
  /**
   * @param {VocabEntry[]} vocab  Canonical vocabulary; **must be index-aligned
   *   with the zero-shot embedding matrix rows** (probes included).
   * @param {Object} [opts]
   * @param {number} [opts.wSwin=0.72]        Base weight of the closed-set head for in-set labels.
   * @param {number} [opts.oovBias=-1.0]      Additive log-score bias for OOV labels (compensates the
   *                                          closed-set head never voting for them). Defaults fitted
   *                                          on the eval sweep (see eval/make-report.mjs): 90.4%
   *                                          Food-101 / 82.6% extended-set top-1.
   * @param {number} [opts.probeMass=0.42]    If total zero-shot probability on non-food probes exceeds
   *                                          this, the image is declared non-food.
   * @param {number} [opts.minConfidence=0.10] Below this fused top-1 prob the result is flagged uncertain.
   */
  constructor(vocab, opts = {}) {
    this.vocab = vocab;
    this.wSwin = opts.wSwin ?? 0.72;
    this.oovBias = opts.oovBias ?? -1.0;
    /** Scale the OOV penalty by the closed-set head's own confidence. */
    this.oovAdaptive = opts.oovAdaptive ?? true;
    this.probeMass = opts.probeMass ?? 0.42;
    this.minConfidence = opts.minConfidence ?? 0.10;
    this.foodIdx = [];
    this.probeIdx = [];
    vocab.forEach((v, i) => (v.nonFood ? this.probeIdx : this.foodIdx).push(i));
  }

  /**
   * @param {Float32Array|null} swinProbs  Probabilities over the 101 Food-101 classes, or
   *   null without that classifier: the zero-shot opinion then stands as it is.
   * @param {Float32Array} zsProbs    Probabilities over the full vocabulary (index-aligned with vocab).
   * @returns {{
   *   top: {id:string, name:string, prob:number, sources:{swin:number|null, zeroShot:number}}[],
   *   all: {id:string, name:string, prob:number}[],
   *   isFood: boolean, uncertain: boolean, nonFoodMass: number
   * }}
   */
  fuse(swinProbs, zsProbs) {
    const EPS = 1e-9;
    let nonFoodMass = 0;
    for (const i of this.probeIdx) nonFoodMass += zsProbs[i];

    // Confidence-adaptive closed-set weight: full weight when Swin is sure,
    // sliding toward the open-vocab head as Swin's own max prob drops.
    let swinMax = 0;
    for (const p of swinProbs ?? []) swinMax = Math.max(swinMax, p);
    const wS = this.wSwin * Math.min(1, swinMax / 0.5);

    // The out-of-set penalty rides the same confidence signal as wS.
    //
    // It exists because the closed-set head never votes for a label outside
    // Food-101, so those labels would otherwise be scored on one head while
    // their rivals are scored on two. But a *low* Swin maximum is itself
    // evidence the dish is not in Food-101 — that is what an unsure closed-set
    // head means — and charging the full penalty then hands the decision to
    // whichever Western dish Swin liked best. A bowl of coconut chutney read as
    // clam chowder is the shape of the bug: coconut chutney is out of set and
    // paid -1.0 while chowder, which Food-101 does contain, was lifted from
    // 0.02 to 0.41 on a vote from a model that has never seen a chutney.
    const oov = this.oovBias * (this.oovAdaptive ? Math.min(1, swinMax / 0.5) : 1);

    const scores = new Float32Array(this.foodIdx.length);
    this.foodIdx.forEach((vi, k) => {
      const v = this.vocab[vi];
      const zLog = Math.log(zsProbs[vi] + EPS);
      if (!swinProbs) scores[k] = zLog;
      else if (v.f101 != null) {
        const sLog = Math.log(swinProbs[v.f101] + EPS);
        scores[k] = wS * sLog + (1 - wS) * zLog;
      } else {
        scores[k] = zLog + oov;
      }
    });

    const fused = softmax(scores);
    const order = [...fused.keys()].sort((a, b) => fused[b] - fused[a]).slice(0, 8);
    const top = order.map((k) => {
      const v = this.vocab[this.foodIdx[k]];
      return {
        id: v.id,
        name: v.name,
        prob: fused[k],
        sources: {
          swin: swinProbs && v.f101 != null ? swinProbs[v.f101] : null,
          zeroShot: zsProbs[this.foodIdx[k]],
        },
      };
    });

    const all = this.foodIdx.map((vi, k) => ({ id: this.vocab[vi].id, name: this.vocab[vi].name, prob: fused[k] }));
    const isFood = nonFoodMass < this.probeMass;
    const uncertain = !isFood || top[0].prob < this.minConfidence;
    return { top, all, isFood, uncertain, nonFoodMass };
  }
}

/**
 * High-level recognizer that owns both heads and the fusion scorer.
 */
export class FoodRecognizer {
  /**
   * @param {import('./swin-classifier.js').SwinFoodClassifier|null} swin optional: the app
   *   does without it, because the dish head learned what it knew at no extra cost
   * @param {import('./zero-shot.js').ZeroShotFoodClassifier} zeroShot
   * @param {FusionScorer} scorer
   * @param {import('./dish-head.js').DishHead|null} [dishHead] names whole dishes
   * @param {import('./plate-head.js').PlateHead|null} [plateHead] finds the plain things on a plate
   */
  constructor(swin, zeroShot, scorer, dishHead = null, plateHead = null) {
    this.swin = swin;
    this.zeroShot = zeroShot;
    this.scorer = scorer;
    this.dishHead = dishHead;
    this.plateHead = plateHead;
  }

  /**
   * Recognize the food in an image (or image region).
   * @param {{data:Uint8ClampedArray,width:number,height:number}} img
   * @param {{whole?:boolean}} [opts] `whole: true` when `img` is an entire
   *   photograph, not a region cut from one — lets the zero-shot head trust
   *   probe classes that are only sound on full frames. See ZeroShotFoodClassifier#blendProbe.
   * @returns {Promise<ReturnType<FusionScorer['fuse']> & {plate:object[]|null, kcal:number|null, timings:{totalMs:number}}>}
   *   `plate`: when the photo is an everyday plate, the foods on it with an amount each;
   *   `kcal`: how many calories the whole photo looks like, for scaling a single dish
   */
  async recognize(img, opts = {}) {
    const t0 = performance.now();
    const [s, z] = await Promise.all([this.swin?.classify(img), this.zeroShot.classify(img, opts)]);
    const result = this.scorer.fuse(s?.probs ?? null, z.probs);
    result.plate = null; result.kcal = null;
    if (opts.whole && this.dishHead) {
      const name = new Map(result.all.map((t) => [t.id, t.name]));
      const seen = this.dishHead.inputs === z.features?.length ? z.features : z.embedding;
      result.top = this.dishHead.name(seen, result.all).slice(0, 8).map((t) => ({ ...t, name: name.get(t.id) ?? t.id }));
      if (this.plateHead && z.features) this.#lookForPlainThings(result, z.features);
      result.uncertain = !result.isFood || result.top[0].prob < this.scorer.minConfidence;
    }
    delete result.all;
    return { ...result, timings: { totalMs: performance.now() - t0 } };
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

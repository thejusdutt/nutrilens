/** Added to both sides before comparing: a few calories more or less are nothing. */
const SLACK = [20, 3, 3, 2];
/** Calories are judged best and matter most; protein, carbohydrate and fat steer. */
const WEIGHT = [1, 0.3, 0.3, 0.3];
/** A scale is believed over any judgement by eye. */
const SCALE = 100;

/**
 * How much there is of each food.
 *
 * A photo has no ruler in it, but it does show whether a plate is full, and whether what
 * is on it is rich. So start from the amounts people usually eat, and change them, all
 * together and as little as possible, until the foods add up to about what the whole
 * plate looks like in calories, protein, carbohydrate and fat, and to its weight if known.
 *
 * @param {{grams:number, per100g:number[], hold:number}[]} foods usual grams; [kcal, protein,
 *   carbs, fat] per 100 g; and how firmly the usual is held on to: at 1 a single food goes
 *   half the way
 * @param {number[]|null} seen the same four for the whole photo, as the camera judges them
 * @param {number|null} [weight] what all of it weighs, off a scale
 * @returns {number[]} grams, each between a quarter and four times the usual unless weighed
 */
export function amounts(foods, seen, weight = null) {
  const size = foods.map(() => 0); // log of how many times the usual
  const grams = () => foods.map((f, i) => f.grams * Math.exp(size[i]));
  const most = Math.log(weight ? 20 : 4);
  // Calories say nothing about how much water or tea there is; a scale does.
  const live = foods.map((f, i) => i).filter((i) => weight || foods[i].per100g[0] >= 5);
  if (!(seen || weight) || !live.length) return grams();
  for (let round = 0; round < 200; round++) {
    let moved = 0;
    for (const i of live) {
      const now = grams();
      let pull = foods[i].hold * size[i]; let give = foods[i].hold;
      const compare = (part, total, want, w) => {
        pull += w * part / total * Math.log(total / want);
        give += w * (part / total) ** 2;
      };
      seen?.forEach((want, k) => {
        const total = foods.reduce((s, f, j) => s + f.per100g[k] * now[j] / 100, 0);
        compare(foods[i].per100g[k] * now[i] / 100, total + SLACK[k], Math.max(0, want) + SLACK[k], WEIGHT[k]);
      });
      if (weight) compare(now[i], now.reduce((s, g) => s + g, 0), weight, SCALE);
      const next = Math.min(most, Math.max(-most, size[i] - pull / give));
      moved = Math.max(moved, Math.abs(next - size[i]));
      size[i] = next;
    }
    if (moved < 1e-3) break;
  }
  const out = grams();
  const sum = out.reduce((s, g) => s + g, 0);
  return weight ? out.map((g) => g * weight / sum) : out;
}

/** Grams nobody would mistake for a measurement. */
export const tidy = (g) => (g < 20 ? Math.max(1, Math.round(g)) : g < 100 ? Math.round(g / 5) * 5 : Math.round(g / 10) * 10);

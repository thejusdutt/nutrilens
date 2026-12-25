/** Added to both sides before comparing: a few calories more or less are nothing. */
const SLACK = [20, 3, 3, 2];
/** Calories are judged best and matter most; protein, carbohydrate and fat steer. */
const WEIGHT = [1, 0.3, 0.3, 0.3];

/**
 * How much there is of each food.
 *
 * A photo has no ruler in it, but it does show whether a plate is full, and whether what
 * is on it is rich. So start from the amounts people usually eat, and change them, all
 * together and as little as possible, until the foods add up to about what the whole
 * plate looks like in calories, protein, carbohydrate and fat.
 *
 * @param {{grams:number, per100g:number[]}[]} foods usual grams; [kcal, protein, carbs, fat] per 100 g
 * @param {number[]|null} seen the same four for the whole photo, as the camera judges them
 * @param {number} hold how firmly the usual amounts are held on to: at 1 a single food goes half the way
 * @returns {number[]} grams, each between a quarter and four times the usual
 */
export function amounts(foods, seen, hold) {
  const size = foods.map(() => 0); // log of how many times the usual
  const grams = () => foods.map((f, i) => f.grams * Math.exp(size[i]));
  // Calories say nothing about how much water or tea there is.
  const live = foods.map((f, i) => i).filter((i) => foods[i].per100g[0] >= 5);
  if (!seen || !live.length) return grams();
  for (let round = 0; round < 80; round++) {
    let moved = 0;
    for (const i of live) {
      const now = grams();
      let pull = hold * size[i]; let give = hold;
      seen.forEach((want, k) => {
        const total = foods.reduce((s, f, j) => s + f.per100g[k] * now[j] / 100, 0) + SLACK[k];
        const share = foods[i].per100g[k] * now[i] / 100 / total;
        pull += WEIGHT[k] * share * Math.log(total / (Math.max(0, want) + SLACK[k]));
        give += WEIGHT[k] * share * share;
      });
      const next = Math.min(Math.log(4), Math.max(-Math.log(4), size[i] - pull / give));
      moved = Math.max(moved, Math.abs(next - size[i]));
      size[i] = next;
    }
    if (moved < 1e-3) break;
  }
  return grams();
}

/** Grams nobody would mistake for a measurement. */
export const tidy = (g) => (g < 20 ? Math.max(1, Math.round(g)) : g < 100 ? Math.round(g / 5) * 5 : Math.round(g / 10) * 10);

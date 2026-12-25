/**
 * From what the camera says to a list of foods with amounts. The app and every
 * evaluation go through here, so a score is a score of what people get.
 */
import { amounts, tidy } from './amounts.js';
import { mainFirst } from './companions.js';
import { mayLieBeside, newBeside } from './beside.js';

export * from './companions.js';
export * from './beside.js';
export * from './around.js';
export { amounts, tidy };

/** How firmly usual amounts are held on to (see `amounts`). The camera learned size on plain food, not on dishes. */
export const PLATE_HOLD = 0.2;
export const DISH_HOLD = 2;
/** A list whose calories are this far (as a logarithm) from what the plate looks like is doubted, if a dish this likely is not. */
const UNEXPLAINED = 0.45;
const A_LIKELY_DISH = 0.3;
/** What this person has had of a food before says more than what people have in general. */
export const OWN_HOLD = 1;

/**
 * @param {{top:{id:string, prob:number}[], plate:{id:string, prob:number}[]|null, dish?:{id:string, prob:number}|null, beside?:{id:string, prob:number}[], seen:number[]|null}} result of FoodRecognizer.recognize
 * @param {(id:string) => object|null} foodById
 * @param {(id:string) => number|null} [own] grams this person usually has of a food, if known
 * @returns {{id:string, prob:number, grams:number}[]} the foods on an everyday plate, or the dish and what lies beside it
 */
export function foodsIn(result, foodById, own = () => null) {
  const known = (list) => list.filter((f) => foodById(f.id));
  // One plain food that is a dish as well (a dosa) is the dish: those come with sides.
  const same = result.plate?.length === 1 && known(result.top).find((d) => `cam:${d.id}` === result.plate[0].id);
  if (same) return withAmounts([same], result.seen, foodById, { own, hold: DISH_HOLD });
  if (result.plate) {
    const list = withAmounts(known(result.plate), result.seen, foodById, { own, hold: PLATE_HOLD });
    if (!result.seen || !(result.dish?.prob >= A_LIKELY_DISH) || !foodById(result.dish.id)) return list;
    // Green salad, 40 kcal, on a plate that looks like 300: no amount of those foods explains it.
    // Where the dish it could also be does, it is that dish: a Caesar salad.
    const off = (items) => Math.abs(Math.log((items.reduce((s, i) => s + (foodById(i.id).per100g?.kcal ?? 0) * i.grams / 100, 0) + 20) / (result.seen[0] + 20)));
    if (off(list) < UNEXPLAINED) return list;
    const dish = withAmounts([result.dish], result.seen, foodById, { own, hold: DISH_HOLD });
    return off(dish) < off(list) - 0.3 ? dish : list;
  }
  const items = mainFirst(known(result.top)).slice(0, 1);
  if (items.length) items.push(...newBeside(items, known(result.beside ?? []).filter((f) => mayLieBeside(foodById(items[0].id).name, f.id)), foodById));
  // A full serving of each would pile up: several foods share what the plate looks like.
  return withAmounts(items, result.seen, foodById, { own, hold: items.length > 1 ? PLATE_HOLD : DISH_HOLD });
}

/** Is the first of these a dish with a name, which may have sides around it (around.js)? */
export const isDish = (items) => items.length > 0 && !items[0].id.startsWith('cam:');

/**
 * @param {{id:string, prob:number, grams?:number, set?:boolean}[]} items `set`: the person said how much, so that stays
 * @param {number[]|null} seen
 * @param {(id:string) => object|null} foodById
 * @param {{own?:(id:string) => number|null, hold?:number, weight?:number|null}} [options] `weight`:
 *   what all the items weigh together, off a scale; it is then divided over them to the gram
 */
export function withAmounts(items, seen, foodById, { own = () => null, hold = PLATE_HOLD, weight = null } = {}) {
  const foods = items.map((item) => {
    const food = foodById(item.id); const mine = own(item.id);
    return {
      grams: item.set ? item.grams : mine ?? food.prior?.servingG ?? 250,
      hold: item.set ? 1e6 : mine ? Math.max(OWN_HOLD, hold) : hold,
      per100g: ['kcal', 'protein', 'carbs', 'fat'].map((k) => food.per100g?.[k] ?? 0),
    };
  });
  const grams = amounts(foods, seen, weight);
  return items.map((item, i) => ({ ...item, grams: weight ? Math.max(1, Math.round(grams[i])) : item.set || grams[i] === foods[i].grams ? foods[i].grams : tidy(grams[i]) }));
}

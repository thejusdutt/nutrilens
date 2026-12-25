/**
 * From what the camera says to a list of foods with amounts. The app and every
 * evaluation go through here, so a score is a score of what people get.
 */
import { amounts, tidy } from './amounts.js';
import { mainFirst } from './companions.js';

export * from './companions.js';
export { amounts, tidy };

/** How firmly usual amounts are held on to (see `amounts`). The camera learned size on plain food, not on dishes. */
export const PLATE_HOLD = 0.2;
export const DISH_HOLD = 2;
/** What this person has had of a food before says more than what people have in general. */
export const OWN_HOLD = 1;

/**
 * @param {{top:{id:string, prob:number}[], plate:{id:string, prob:number}[]|null, seen:number[]|null}} result of FoodRecognizer.recognize
 * @param {(id:string) => object|null} foodById
 * @param {(id:string) => number|null} [own] grams this person usually has of a food, if known
 * @returns {{id:string, prob:number, grams:number}[]} the foods on an everyday plate, or the one dish
 */
export function foodsIn(result, foodById, own = () => null) {
  const known = (list) => list.filter((f) => foodById(f.id));
  const items = result.plate ? known(result.plate) : mainFirst(known(result.top)).slice(0, 1);
  return withAmounts(items, result.seen, foodById, { own, hold: result.plate ? PLATE_HOLD : DISH_HOLD });
}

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

/**
 * From what the camera says to a list of foods with amounts. The app and every
 * evaluation go through here, so a score is a score of what people get.
 */
import { amounts, tidy } from '@nutrilens/food-recognition';
import { mainFirst } from './companions.js';

export * from './companions.js';

/** How firmly a dish is held to its usual serving: the camera learned size on plain food, not on dishes. */
export const DISH_HOLD = 2;

/**
 * @param {{top:{id:string, prob:number}[], plate:object[]|null, seen:number[]|null}} result of FoodRecognizer.recognize
 * @param {(id:string) => object|null} foodById
 * @returns {{id:string, prob:number, grams:number}[]} the foods on an everyday plate, or the one dish
 */
export function foodsIn(result, foodById) {
  if (result.plate) return result.plate.filter((f) => foodById(f.id));
  const [main] = mainFirst(result.top.filter((t) => foodById(t.id)));
  if (!main) return [];
  const food = foodById(main.id);
  const usual = food.prior?.servingG ?? 250;
  const per100g = ['kcal', 'protein', 'carbs', 'fat'].map((k) => food.per100g?.[k] ?? 0);
  const [grams] = amounts([{ grams: usual, per100g }], result.seen, DISH_HOLD);
  return [{ id: main.id, prob: main.prob, grams: grams === usual ? usual : tidy(grams) }];
}

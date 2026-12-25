/**
 * From what the camera says to a list of foods with amounts. The app and every
 * evaluation go through here, so a score is a score of what people get.
 */
import { howMuch, tidy } from '@nutrilens/food-recognition';
import { mainFirst } from './companions.js';

export * from './companions.js';

/** How far the look of the whole photo moves the helping of a single dish. */
export const DISH_PULL = 0.35;

/**
 * @param {{top:{id:string, prob:number}[], plate:object[]|null, kcal:number|null}} result of FoodRecognizer.recognize
 * @param {(id:string) => object|null} foodById
 * @returns {{id:string, prob:number, grams:number}[]} the foods on an everyday plate, or the one dish
 */
export function foodsIn(result, foodById) {
  if (result.plate) return result.plate.filter((f) => foodById(f.id));
  const [main] = mainFirst(result.top.filter((t) => foodById(t.id)));
  if (!main) return [];
  const food = foodById(main.id);
  const usual = food.prior?.servingG ?? 250;
  const size = result.kcal ? howMuch((food.per100g?.kcal ?? 0) * usual / 100, result.kcal, DISH_PULL) : 1;
  return [{ id: main.id, prob: main.prob, grams: size === 1 ? usual : tidy(usual * size) }];
}

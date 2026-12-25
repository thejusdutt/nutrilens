/**
 * What may be listed next to a dish that has a name.
 *
 * The camera's list of plain foods was made for plates without a name of their own. Asked about a
 * dish, it also describes the dish: fried rice is "white rice", masala chai "tea with milk", jalebi
 * "spaghetti". Listing those counts a food twice. So only things people serve beside a dish are
 * taken from it, and never the kind of thing the dish itself is.
 */
import { CHUTNEY_COLOUR } from './companions.js';

const DRINKS = 'lassi coffee espresso coffee-with-milk cappuccino tea tea-with-milk milk hot-chocolate orange-juice apple-juice cola zero-sugar-cola iced-tea smoothie red-wine white-wine rose-wine sparkling-wine beer cocktail';
const BREADS = 'white-bread bread-roll wholemeal-bread rye-bread sourdough-bread toast pita-bread naan tortilla crackers croutons poori bhatura chapati paratha papad injera cornbread prawn-crackers';
const RICES = 'white-rice brown-rice couscous quinoa polenta';
const POTATOES = 'boiled-potatoes baked-potato mashed-potatoes chips rosti potato-salad sweet-potato plantain cassava onion-rings';
const RAW = 'green-salad mixed-salad tomato cucumber pickles onion radish lemon avocado olives black-olives green-olives fresh-herbs kimchi coleslaw sauerkraut edamame seaweed';
const VEGETABLES = 'cooked-carrots carrot cooked-tomato broccoli cauliflower brussels-sprouts mixed-vegetables green-beans peas spinach asparagus sweetcorn mushrooms red-cabbage beans refried-beans';
const SAUCES = 'coconut-chutney tomato-chutney green-chutney peanut-chutney tamarind-chutney chutney-powder indian-pickle raita sambar rasam chilli-sauce fish-sauce-dip dipping-sauce peanut-sauce salsa guacamole hummus tzatziki ketchup mayonnaise mustard soy-sauce sweet-and-sour-sauce gravy sour-cream yogurt butter';
const SMALL = 'boiled-egg fried-egg bacon sausage vada idli dosa samosa miso-soup aloo-masala vegetable-poriyal gulab-jamun payasam halwa jalebi';
/** Eaten with bread or rice; beside another curry they are the dish under another name. */
const CURRIES = 'dal chana-masala rajma paneer-curry vegetable-curry chicken-curry fish-curry kurma';
const SWEET = 'ice-cream whipped-cream maple-syrup honey jam strawberries blueberries raspberries banana mango kiwi cherries grapes orange';
const list = (...groups) => new Set(groups.join(' ').split(' ').map((s) => `cam:${s}`));
/** Plain foods of the camera's list that are dishes with company, like a dosa. */
export const COMES_WITH_SIDES = list('dosa idli vada uttapam upma poha pongal khichdi poori bhatura chapati paratha naan biryani pulao curd-rice lemon-rice samosa pakora vada-pav pav-bhaji dhokla dal chana-masala rajma paneer-curry fish-curry chicken-curry');
const SAVOURY_SIDES = list(DRINKS, BREADS, RICES, POTATOES, RAW, VEGETABLES, SAUCES, SMALL, CURRIES, 'banana mango strawberries orange watermelon');
const SWEET_SIDES = list(DRINKS, SWEET, 'butter bacon');

const SWEET_DISH = /\b(cakes?|cupcakes?|pie|tart|pudding|ice cream|sundae|gelato|pancakes?|waffles?|crepes?|french toast|mousse|brulee|panna cotta|baklava|cannoli|beignets?|churros|donuts?|doughnuts?|macarons?|cookies?|biscuits?|brownies?|strudel|cobbler|tiramisu|custard|jalebi|jamun|halwa|ladoo|barfi|kheer|rasmalai|mochi|dessert|sweet|frozen yogurt|bread pudding|parfait|shortcake|eclairs?|trifle|turnover)\b/;
/** The dish is this kind of thing → these are the dish itself, not something beside it. */
const ITSELF = [
  [/\b(rice|biryani|pulao|risotto|paella|nasi|congee|bibimbap|sushi|onigiri|jollof|khichdi|pongal|donburi|kimbap|gimbap|porridge|xoi|thali|idli|vada|upma)\b/, RICES],
  [/\b(bread|naan|roti|chapati|paratha|poori|bhature|sandwich|toast|burger|hamburger|pizza|taco|tacos|burrito|quesadilla|bun|pav|banh mi|dosa|uttapam|shawarma|gyro|hot dog|club|blt|focaccia|bruschetta|dabeli|kathi|wrap|tortilla|enchiladas|spring rolls|pita|bagel)\b/, BREADS.replace('papad ', '')],
  // What is in a burger or on a pizza is not a side salad.
  [/\b(sandwich|burger|hamburger|taco|tacos|burrito|quesadilla|banh mi|shawarma|gyro|hot dog|club|blt|dabeli|kathi|wrap|pita|bagel|kebab|falafel|vada pav|sliders?)\b/, `${RAW} ${VEGETABLES} bacon sausage`],
  [/\b(pizza|flammkuchen|focaccia|bruschetta|lahmacun|pide)\b/, `${RAW.replace('green-salad mixed-salad ', '')} ${VEGETABLES} bacon sausage`],
  [/\b(fries|poutine|potato|potatoes|aloo|chips|croquettes?|croquetas|rosti|aligot|onion rings|calamari)\b/, `${POTATOES} aloo-masala`],
  [/\b(salad|slaw|coleslaw|ceviche|tabbouleh|som tam|kimchi)\b/, `${RAW} ${VEGETABLES}`],
  [/\b(soup|stew|sambar|ramen|pho|laksa|bisque|chowder|broth|sinigang|tom yum|goulash|curry|masala|gobi|bhindi|paneer|korma|noodles?|chow mein|pad thai|japchae|ratatouille|casserole|jjigae|tagine|hot pot|stir|ragout|dal|rajma)\b/, `${VEGETABLES} ${CURRIES} vegetable-poriyal tomato miso-soup sambar rasam gravy soy-sauce`],
  [/\b(chai|tea|coffee|latte|shake|milkshake|lassi|juice|lemonade|smoothie)\b/, DRINKS],
  [/\b(chole|chana)\b/, 'chana-masala'],
  [/\b(eggs?|omelettes?|omelet|benedict|frittata|quiche)\b/, 'boiled-egg fried-egg'],
  [/\b(dumplings|gyoza|momos?)\b/, 'gravy'],
].map(([dish, foods]) => [dish, list(foods)]);

/** One food under a name from each list. */
const SYNONYMS = { 'french fries': 'chips', 'plain rice': 'white rice', 'rice, white': 'white rice' };

const fold = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (name) => new Set(fold(name).split(/[^a-z]+/).filter((w) => w.length > 2).map((w) => w.replace(/s$/, '')));
/** "Fried rice" and "Rice, fried" are one food; so are "Dosa" and "Masala dosa": listing both would count it twice. */
export function sameFood(a, b) {
  const [x, y] = [a, b].map((n) => words(SYNONYMS[n.toLowerCase()] ?? n)).sort((p, q) => p.size - q.size);
  return x.size > 0 && [...x].every((w) => y.has(w));
}

/** @param {string} dish the dish's name @param {string} id a plain food of the camera's list */
export function mayLieBeside(dish, id) {
  const name = fold(dish);
  if (SWEET_DISH.test(name)) return SWEET_SIDES.has(id);
  return SAVOURY_SIDES.has(id) && !ITSELF.some(([re, foods]) => foods.has(id) && re.test(name));
}

const colour = (id) => CHUTNEY_COLOUR[id.replace(/^cam:/, '')];

/**
 * Those of `found` that are news next to `items`: things people serve beside such a dish, nothing
 * twice, and one chutney of a colour.
 * @template {{id:string}} T
 * @param {{id:string}[]} items the dish, then what is already listed beside it
 * @param {T[]} found
 * @param {(id:string) => object|null} foodById
 * @returns {T[]}
 */
export function newBeside(items, found, foodById) {
  const there = [...items]; const news = [];
  for (const f of found) {
    const name = foodById(f.id)?.name;
    if (!name || (items.length && !mayLieBeside(foodById(items[0].id).name, f.id))) continue;
    if (there.some((i) => sameFood(foodById(i.id).name, name) || (colour(f.id) && colour(i.id) === colour(f.id)))) continue;
    there.push(f); news.push(f);
  }
  return news;
}

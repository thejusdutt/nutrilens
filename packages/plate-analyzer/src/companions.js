/**
 * Which dish a side belongs to, and which chutneys are one bowl.
 *
 * Until December 2026 this file also searched for sides, naming twelve small pieces of the
 * photo and keeping what a list like the one below allowed. The camera now has a list of
 * plain foods of its own and finds more with four larger looks: see around.js.
 */

/**
 * Chutneys by colour. Bowls of one colour look alike on a photo (tomato,
 * onion and peanut are all orange), so a plate logs at most one chutney per
 * colour, and one bowl cannot be logged as both white and orange.
 */
export const CHUTNEY_COLOUR = {
  'coconut-chutney': 'white',
  'tomato-chutney': 'orange',
  'peanut-chutney': 'orange',
  'onion-chutney': 'orange',
  'green-chutney': 'green',
  chutney: 'brown', // sweet tamarind / date
  'tamarind-chutney': 'brown',
};
const CHUTNEYS = ['coconut-chutney', 'tomato-chutney', 'peanut-chutney', 'onion-chutney', 'green-chutney'];

/** main dish id → foods that are commonly served beside it. */
export const GOES_WITH = {
  idli: ['sambar', ...CHUTNEYS, 'vada'],
  dosa: ['sambar', ...CHUTNEYS, 'vada'],
  'masala-dosa': ['sambar', ...CHUTNEYS, 'vada'],
  vada: ['sambar', ...CHUTNEYS, 'idli'],
  upma: ['sambar', ...CHUTNEYS],
  hamburger: ['french-fries', 'onion-rings'],
  omelette: ['french-fries', 'green-salad'],
  rajma: ['plain-rice', 'chapati'],
  dal: ['plain-rice', 'chapati'],
  'chana-masala': ['plain-rice', 'poori', 'chapati'],
  'chicken-curry': ['plain-rice', 'naan', 'chapati'],
  paratha: ['yogurt-plain'],
  poha: ['jalebi'],
  samosa: ['green-chutney', 'chutney'],
  dumplings: ['chutney'],
  pancakes: ['blueberries'],
  'kung-pao-chicken': ['plain-rice'],
  'general-tso-chicken': ['plain-rice'],
  'sweet-and-sour-pork': ['plain-rice', 'fried-rice'],
  'mapo-tofu': ['plain-rice'],
  // World cuisines (2026-09-26): the pairings a set meal or plate comes with.
  katsu: ['plain-rice', 'miso-soup', 'green-salad'],
  'curry-rice-jp': ['miso-soup'],
  ramen: ['gyoza'],
  sushi: ['miso-soup'],
  bulgogi: ['plain-rice', 'kimchi'],
  bibimbap: ['kimchi'],
  'green-curry': ['plain-rice'],
  shawarma: ['french-fries', 'hummus'],
  falafel: ['hummus', 'pita'],
  hummus: ['falafel', 'pita'],
  'doro-wat': ['injera'],
  feijoada: ['plain-rice'],
  goulash: ['plain-rice'],
  tacos: ['guacamole', 'mexican-rice', 'refried-beans'],
  burrito: ['mexican-rice', 'refried-beans'],
  enchiladas: ['mexican-rice', 'refried-beans'],
  // Plain chips, not "nachos" — in the database that is the loaded dish with cheese.
  guacamole: ['tortilla-chips'],
  nachos: ['guacamole'],
  // Curries from the dish library, which the dish head can name as the main dish.
  ...Object.fromEntries(['dal-makhani', 'mutton-curry', 'fish-curry', 'kadai-paneer', 'shahi-paneer', 'mutton-korma', 'vindaloo',
    'mutton-handi', 'lamb-rogan-josh'].map((slug) => [`lib:${slug}`, ['plain-rice', 'naan', 'chapati']])),
};

/**
 * Put the main dish first when a side came out on top.
 *
 * A photo of idli and vada with a big bowl of sambar can read "sambar" by a hair
 * over either. But idli and vada both come with sambar, so their probabilities are
 * votes for one plate: when the mains a side belongs to outweigh it together, the
 * likeliest of them is the dish and the side will be found beside it.
 * @template {{id:string, prob:number}} T
 * @param {T[]} top candidates, most likely first
 * @returns {T[]}
 */
export function mainFirst(top) {
  const [first] = top;
  if (!first) return top;
  const mains = top.filter((t) => t !== first && GOES_WITH[t.id]?.includes(first.id));
  if (mains.reduce((s, t) => s + t.prob, 0) <= first.prob) return top;
  return [mains[0], ...top.filter((t) => t !== mains[0])];
}

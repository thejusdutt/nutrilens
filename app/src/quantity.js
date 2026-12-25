/**
 * What someone means by "2 eggs" or "150 g rice": how much, and of what.
 * And which of a food's household measures is the one they would pick.
 */

import { singular } from '@nutrilens/nutrition-engine';

const WORDS = { half: 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const GRAMS = { g: 1, gm: 1, gms: 1, gram: 1, grams: 1, kg: 1000, ml: 1 };

/**
 * @param {string} query as typed
 * @returns {{food:string, count:number|null, grams:number|null}} what is left to
 *   search for, and at most one of a number of servings or a weight
 */
export function parseQuantity(query) {
  const q = query.trim().toLowerCase();
  const none = { food: q, count: null, grams: null };
  const m = /^(\d+(?:[.,]\d+)?|[a-z]+)\s*([a-z]+)?\s+(.*)$/.exec(q);
  if (!m) return none;
  const n = /^\d/.test(m[1]) ? Number(m[1].replace(',', '.')) : WORDS[m[1]];
  if (!(n > 0) || n > 5000) return none;
  if (m[2] && GRAMS[m[2]] && m[3]) return { food: m[3], count: null, grams: n * GRAMS[m[2]] };
  const food = q.slice(m[1].length).trim();
  // "2% milk" and "7up" are names, and nobody eats 150 eggs: that was a weight.
  return /^\d/.test(m[1]) && !/^\s/.test(q.slice(m[1].length)) ? none : n > 20 ? { food, count: null, grams: n } : { food, count: n, grams: null };
}

/** Measures nobody serves food in: areas and volumes of a survey, and one maker's packs. */
const ODD = /\binch\b|\bfl oz\b|\bpackage\b|\bcontainer\b|calorie|\bpot\b|\bsprig\b|single serving|\bpouch\b|\bbox\b|\bbag\b|crust not eaten|yield|guideline|\boz\b|\blb\b/i;
/** With no typical serving to go by, how natural a measure is. Lower is better. */
const NATURAL = [[/\bmedium\b|\bregular\b/i, 0.1], [/\bserving\b/i, 0.2], [/\bpiece\b|\bslice\b|\bitem\b/i, 0.3], [/\bcup\b/i, 0.4],
  [/\blarge\b|\bsmall\b/i, 0.5], [/\btablespoon\b|\btbsp\b/i, 0.7]];

/**
 * Order a food's measures with the likeliest first. The first one is what a single
 * tap logs, and USDA's own order put "1 linear inch" (15 kcal) before "1 banana".
 * @param {[string, number][]} portions
 * @param {{servingG?:number|null, name?:string}} food typical serving in grams, if known
 * @returns {[string, number][]}
 */
export function orderServings(portions, { servingG = null, name = '' } = {}) {
  const own = singular(name.toLowerCase().split(/[^a-z]+/).filter(Boolean).at(servingG ? -1 : 0) ?? '');
  const cost = ([label, grams]) => {
    const l = label.toLowerCase().replace(/\(.*?\)/g, ''); // "1 cup (8 fl oz)" is a cup
    const natural = own && l.split(/[^a-z]+/).map(singular).includes(own) ? 0 : NATURAL.find(([re]) => re.test(l))?.[1] ?? 0.8;
    const off = servingG ? Math.abs(Math.log(grams / servingG)) : grams < 5 ? 2 : 0;
    return (ODD.test(l) ? 4 : 0) + off + natural * (servingG ? 0.3 : 1) + (/extra.?(large|small)|mini|snack.?size/.test(l) ? 0.3 : 0);
  };
  return portions.map((p, i) => [p, cost(p), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([p]) => p);
}

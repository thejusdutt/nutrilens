/**
 * The full USDA table (app/public/data/usda-foods.json) as food records, and the
 * search over it.
 *
 * USDA names foods for a catalogue, not for a person: "Rice, brown, cooked, NS as
 * to fat". And it is American: a cook looking for besan or aubergine finds
 * nothing. So names are tidied for display and the words people use are mapped
 * to the words USDA uses.
 */

import { singular } from '@nutrilens/nutrition-engine';

/** What people type → what USDA calls it. Every word of one alternative must match. */
export const SYNONYMS = {
  atta: ['wheat flour whole'], maida: ['wheat flour white'], besan: ['chickpea flour'], sooji: ['semolina'], suji: ['semolina'],
  rava: ['semolina'], dal: ['lentils', 'mung', 'pigeon peas'], daal: ['lentils', 'mung', 'pigeon peas'], toor: ['pigeon peas'],
  tur: ['pigeon peas'], moong: ['mung'], urad: ['mungo'], chana: ['chickpeas'], chole: ['chickpeas'], rajma: ['kidney beans'],
  lobia: ['cowpeas'], masoor: ['lentils pink', 'lentils'], garbanzo: ['chickpeas'], ghee: ['butter clarified', 'ghee'],
  curd: ['yogurt'], dahi: ['yogurt'], paneer: ['cheese paneer', 'queso blanco'], jeera: ['cumin'], haldi: ['turmeric'],
  methi: ['fenugreek'], dhania: ['coriander'], hing: ['asafoetida'], elaichi: ['cardamom'], adrak: ['ginger'], lahsun: ['garlic'],
  aloo: ['potato'], pyaz: ['onion'], palak: ['spinach'], gobi: ['cauliflower'], bhindi: ['okra'], baingan: ['eggplant'],
  brinjal: ['eggplant'], aubergine: ['eggplant'], courgette: ['zucchini'], capsicum: ['peppers sweet'], lauki: ['gourd'],
  karela: ['balsam-pear', 'bitter melon'], bajra: ['millet'], jowar: ['sorghum'], ragi: ['millet'], poha: ['rice'],
  murgh: ['chicken'], gosht: ['lamb', 'goat'], mutton: ['lamb', 'goat'], anda: ['egg'], doodh: ['milk'],
  prawn: ['shrimp'], prawns: ['shrimp'], mince: ['ground'], rocket: ['arugula'], coriander: ['cilantro'], swede: ['rutabaga'],
  beetroot: ['beets'], chips: ['french fries'], crisps: ['potato chips'], porridge: ['oatmeal'], yoghurt: ['yogurt'],
  maize: ['corn'], groundnut: ['peanut'], groundnuts: ['peanuts'], ladyfinger: ['okra'], yuca: ['cassava'], mooli: ['radish'],
  daikon: ['radish oriental'], scallion: ['onions spring'], rice: ['rice'], soya: ['soy'],
};

/** "Lentils, NFS" → "Lentils"; "NS as to fat" → "fat not specified". */
export const tidyName = (name) => name
  .replace(/,? NFS\b/g, '')
  .replace(/,? NS as to ([^,;]+)/g, ', $1 not specified')
  .replace(/^, /, '')
  .trim();

const wordsOf = (s) => s.toLowerCase().split(/[^a-z0-9%]+/).filter(Boolean).map(singular);

/**
 * Index the names; a food's record is built when it is asked for. Building 11,500
 * of them up front froze a mid-range phone for most of a second.
 * @param {{nutrients:string[], foods:Array}} table parsed usda-foods.json
 * @returns {{get:(id:string)=>object|null, index:object[]}}
 */
export function readUsdaTable(table) {
  const rows = new Map();
  const index = table.foods.map((row) => {
    const id = `usda:${row[1]}`;
    const name = tidyName(row[0]);
    rows.set(id, row);
    return { id, name, brand: brandOf(row), words: wordsOf(name) };
  });
  const built = new Map();
  const get = (id) => {
    if (!built.has(id) && rows.has(id)) built.set(id, record(id, rows.get(id), table.nutrients));
    return built.get(id) ?? null;
  };
  return { get, index };
}

const brandOf = (row) => (row[2] === 'sr' ? 'USDA ingredient' : 'USDA');

function record(id, row, nutrients) {
  const [rawName, , , values, portions] = row;
  const per100g = {};
  // A gap in USDA's data stays a gap: writing 0 would claim it was measured.
  nutrients.forEach((key, i) => { if (values[i] != null) per100g[key] = values[i]; });
  return {
    id, kind: 'usda', name: tidyName(rawName), brand: brandOf(row), per100g, portions,
    prior: { servingG: portions[0]?.[1] ?? 100 },
  };
}

/** How well one typed word matches a name: whole word, start of a word, or not. */
const wordScore = (words, token) => (words.includes(token) ? 6 : words.some((w) => w.startsWith(token)) ? 4 : 0);

/**
 * Score a name for a query, or null when some word does not match. The first
 * word of a USDA name is the food itself and the rest are details, so a match
 * there counts for more and every extra detail counts a little against.
 * @param {{words:string[]}} entry its name's words, singular
 * @param {string[]} tokens the words typed, singular
 */
export function scoreName({ words }, tokens) {
  let score = 0;
  for (const t of tokens) {
    let best = wordScore(words, t);
    if (words[0] === t) best += 3;
    for (const alt of SYNONYMS[t] ?? []) {
      const parts = alt.split(' ').map(singular);
      // Whole words only: an "anda" is an egg, not eggnog.
      const each = parts.map((p) => (words.includes(p) ? 6 : 0));
      if (each.every(Boolean)) best = Math.max(best, 5 + (words[0].startsWith(parts[0]) ? 2 : 0));
    }
    if (!best) return null;
    score += best;
  }
  const q = tokens.join(' ');
  const name = words.join(' ');
  if (name === q) score += 30;
  else if (name.startsWith(`${q} `)) score += 6;
  return score - Math.min(6, Math.max(0, words.length - tokens.length) * 0.5);
}

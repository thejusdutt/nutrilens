/**
 * The full USDA table (app/public/data/usda-foods.json) as food records, and the
 * search over it.
 *
 * USDA names foods for a catalogue, not for a person: "Rice, brown, cooked, NS as
 * to fat". And it is American: a cook looking for besan or aubergine finds
 * nothing. So names are tidied for display and the words people use are mapped
 * to the words USDA uses.
 */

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

const wordsOf = (s) => s.toLowerCase().split(/[^a-z0-9%]+/).filter(Boolean);

/**
 * @param {{nutrients:string[], foods:Array}} table parsed usda-foods.json
 * @returns {{foods:Map<string,object>, index:object[]}}
 */
export function readUsdaTable(table) {
  const foods = new Map();
  const index = [];
  for (const [rawName, fdcId, source, values, portions] of table.foods) {
    const id = `usda:${fdcId}`;
    const name = tidyName(rawName);
    const per100g = {};
    // A gap in USDA's data stays a gap: writing 0 would claim it was measured.
    table.nutrients.forEach((key, i) => { if (values[i] != null) per100g[key] = values[i]; });
    foods.set(id, {
      id, kind: 'usda', name, brand: source === 'sr' ? 'USDA ingredient' : 'USDA', per100g, portions,
      prior: { servingG: portions[0]?.[1] ?? 100 },
    });
    index.push({ id, name, words: wordsOf(name), lower: name.toLowerCase() });
  }
  return { foods, index };
}

/** How well one typed word matches a name: whole word, start of a word, or not. */
const wordScore = (words, token) => (words.includes(token) ? 6 : words.some((w) => w.startsWith(token)) ? 4 : 0);

/**
 * Score a name for a query, or null when some word does not match. The first
 * word of a USDA name is the food itself and the rest are details, so a match
 * there counts for more and every extra detail counts a little against.
 * @param {{words:string[], lower:string}} entry
 * @param {string[]} tokens
 * @param {string} q the whole query, lower case
 */
export function scoreName({ words, lower }, tokens, q) {
  let score = 0;
  for (const t of tokens) {
    let best = wordScore(words, t);
    if (words[0] === t || words[0] === `${t}s`) best += 3;
    for (const alt of SYNONYMS[t] ?? []) {
      const parts = alt.split(' ');
      const each = parts.map((p) => wordScore(words, p));
      if (each.every(Boolean)) best = Math.max(best, 5 + (words[0].startsWith(parts[0]) ? 2 : 0));
    }
    if (!best) return null;
    score += best;
  }
  if (lower === q) score += 30;
  else if (lower.startsWith(q)) score += 6;
  return score - Math.min(6, Math.max(0, words.length - tokens.length) * 0.5);
}

import { crop } from '@nutrilens/image-preprocess';
import { eightBits } from './layer.js';

/**
 * What lies around a dish: a dollop of chutney, a bowl of sambar, a pile of palya.
 *
 * The other heads learned from whole photos, and a small pile seen from near is not a small
 * photo of a dish: they took coconut chutney for cheese and potato palya for upma. This layer
 * learned from pieces of 947 photos on which every food was marked with its place
 * (tools/camera/marked.txt, close.py).
 *
 * The photo is looked at in about twenty overlapping pieces, SMALL of its short side: a smear of
 * chutney is only seen well when a piece has it near its middle. A food counts for more when a
 * second piece shows it as well, and when it is what people have with such a dish. On photos
 * left out of training that finds 71% of the sides, and 83% of what it lists is there. Dishes of
 * kitchens it knows less about get four larger looks more, at the corners (LARGE), for the plate head
 * to name what this one cannot.
 *
 * File format: `close.json` holds { inputs, scale, weights: [best piece, second best,
 * company, bias], minProb, minElse, foods: [{ id, company: [one a group of COMPANY, then other] }] };
 * `close.bin` holds, for n foods and d inputs, float32 scale[n], bias[n], then int8 weights [n × d].
 */
const SMALL = 0.42;
const LARGE = 0.62;
/** Share of a small piece its neighbour starts further on. */
const STEP = 0.62;

/** Which dishes keep the same company. */
const COMPANY = [
  /dosa|uttapam|pesarattu|adai/i,
  /idli|vada\b|upma|pongal|poha|appam|paniyaram|puttu/i,
  /samosa|pakora|vada pav|dhokla|kachori|dabeli|bajji|bonda|cutlet/i,
  /bhatur|poori|chana|chole|curry|dal\b|rajma|naan|chapati|roti|paratha|pav bhaji|paneer|masala$|gobi|korma|thali|palak|kofta/i,
  /rice|biryani|pulao/i,
];

/** Which of them, or -1 */
const groupOf = (dish) => COMPANY.findIndex((re) => re.test(dish));

/** Pieces of `size` that cover the photo, each a square. */
function pieces(width, height, size, step) {
  const n = (length) => (length > size ? Math.max(2, Math.ceil((length - size) / (size * step)) + 1) : 1);
  const [nx, ny] = step ? [n(width), n(height)] : [2, 2];
  return Array.from({ length: nx * ny }, (_, i) => ({
    x: nx > 1 ? Math.round((i % nx) * (width - size) / (nx - 1)) : 0, y: ny > 1 ? Math.round(Math.floor(i / nx) * (height - size) / (ny - 1)) : 0, size: Math.round(size),
  }));
}

/** The pieces a photo is looked at in. */
export function closerLooks(width, height) {
  const short = Math.min(width, height);
  return { small: pieces(width, height, short * SMALL, STEP), large: pieces(width, height, short * LARGE, 0) };
}

export class CloseHead {
  constructor(meta, buffer) {
    const n = meta.foods.length;
    if (buffer.byteLength !== n * (8 + meta.inputs)) throw new Error('close head does not match its description');
    Object.assign(this, meta);
    this.layer = eightBits(new Float32Array(buffer, 0, n), new Float32Array(buffer, n * 4, n), new Int8Array(buffer, n * 8));
    this.known = new Set(meta.foods.map((f) => f.id));
  }

  /** @param {Float32Array} features what the recognition model saw in a piece @returns {Float32Array} log-odds of each food */
  read(features) {
    return this.layer(Float32Array.from(features, (v) => v * this.scale));
  }

  /**
   * @param {Float32Array[]} looks what `read` makes of each piece
   * @param {string} dish the name of the dish they surround
   * @returns {{id:string, prob:number, or:{id:string, prob:number}[]}[]} the foods that are there,
   *   likeliest first, each with what else it might be
   */
  judge(looks, dish) {
    const group = groupOf(dish);
    const [first, second, company, bias] = this.weights;
    // Kept within what a hundredth of a percent stands for, as when the weights were learned.
    const calm = (v) => Math.max(-9.21, Math.min(9.21, v));
    const all = this.foods.map((food, i) => {
      const [a, b = a] = looks.map((l) => l[i]).sort((p, q) => q - p);
      return { id: food.id, prob: 1 / (1 + Math.exp(-(first * calm(a) + second * calm(b) + company * food.company.at(group) + bias))) };
    }).sort((p, q) => q.prob - p.prob);
    const or = all.filter((f) => f.prob < this.minProb).slice(0, 5);
    return all.filter((f) => f.prob >= this.minProb).map((f) => ({ ...f, or }));
  }

  /**
   * @param {{data:Uint8ClampedArray, width:number, height:number}} photo
   * @param {string} dish
   * @param {(piece:object) => Promise<Float32Array>} features the recognition model
   * @param {(features:Float32Array) => {id:string, prob:number}[]} [others] foods this head does not know, seen in a corner
   */
  async lookAround(photo, dish, features, others) {
    const at = ({ x, y, size }) => features(crop(photo, x, y, size, size));
    const { small, large } = closerLooks(photo.width, photo.height);
    const looks = [];
    for (const p of small) looks.push(this.read(await at(p)));
    const rest = new Map();
    for (const p of others && groupOf(dish) < 0 ? large : []) {
      for (const o of others(await at(p))) if (o.prob >= this.minElse && !this.known.has(o.id) && o.prob > (rest.get(o.id)?.prob ?? 0)) rest.set(o.id, o);
    }
    return [...this.judge(looks, dish), ...rest.values()].sort((p, q) => q.prob - p.prob);
  }
}

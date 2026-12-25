import { crop } from '@nutrilens/image-preprocess';
import { mayLieBeside } from './beside.js';

/**
 * What lies around a dish and the first look missed.
 *
 * The camera looks at the middle square of a photo, and a bowl of chutney is small in it or
 * cut off by its edge. So, once the dish is on screen, it looks again at the four corners, each
 * a square of CLOSE of the photo's short side: large enough to know a bowl on a table from a
 * plate of soup, and together they reach the ends of a long photo. Only things that people
 * serve beside such a dish are taken (beside.js), at a higher bar than in the first look,
 * because the camera did not learn from pieces of photos.
 *
 * What this finds against the search it replaced is in eval/results/WORLD_PHOTOS.md.
 */
export const CLOSE = 0.62;
/** How sure a look at a corner has to be. */
export const CLOSE_PROB = 0.7;

/** The corners, clockwise from the top left. */
export function corners(width, height) {
  const side = Math.round(Math.min(width, height) * CLOSE);
  return [[0, 0], [width - side, 0], [width - side, height - side], [0, height - side]].map(([x, y]) => ({ x, y, w: side, h: side }));
}

/**
 * @param {object} args
 * @param {{data:Uint8ClampedArray,width:number,height:number}} args.image
 * @param {string} args.mainId the dish the photo was named as
 * @param {(img:object) => Promise<{id:string, prob:number}[]>} args.look the plain foods on a piece of the photo
 * @param {(id:string) => object|null} args.foodById
 * @param {number} [args.minProb]
 * @returns {Promise<{id:string, prob:number}[]>} likeliest first
 */
export async function lookAround({ image, mainId, look, foodById, minProb = CLOSE_PROB }) {
  const { name } = foodById(mainId);
  const best = new Map();
  for (const { x, y, w, h } of corners(image.width, image.height)) {
    for (const f of await look(crop(image, x, y, w, h))) {
      if (f.prob >= minProb && f.prob > (best.get(f.id)?.prob ?? 0) && foodById(f.id) && mayLieBeside(name, f.id)) best.set(f.id, f);
    }
  }
  return [...best.values()].sort((a, b) => b.prob - a.prob);
}

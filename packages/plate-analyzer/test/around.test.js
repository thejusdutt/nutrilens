import { describe, it, expect } from 'vitest';
import { corners, lookAround, CLOSE_PROB } from '../src/index.js';

const image = { data: new Uint8ClampedArray(100 * 50 * 4), width: 100, height: 50 };
const foodById = (id) => ({ name: id.replace(/^cam:/, '').replaceAll('-', ' ') });
/** Answers look by look, from the top left corner clockwise. */
const scripted = (answers) => { let i = 0; return async () => (answers[i++] ?? []); };

describe('looking around a dish', () => {
  it('reaches all four corners of a long photo', () => {
    expect(corners(100, 50)).toEqual([[0, 0], [69, 0], [69, 19], [0, 19]].map(([x, y]) => ({ x, y, w: 31, h: 31 })));
  });

  it('takes what people serve beside the dish, once, at its best score', async () => {
    const found = await lookAround({
      image, mainId: 'dosa', foodById,
      look: scripted([[{ id: 'cam:coconut-chutney', prob: 0.7 }], [{ id: 'cam:coconut-chutney', prob: 0.9 }, { id: 'cam:pizza', prob: 0.99 }], [{ id: 'cam:sambar', prob: 0.8 }]]),
    });
    expect(found).toEqual([{ id: 'cam:coconut-chutney', prob: 0.9 }, { id: 'cam:sambar', prob: 0.8 }]);
  });

  it('leaves out what it is not sure of', async () => {
    expect(await lookAround({ image, mainId: 'dosa', foodById, look: scripted([[{ id: 'cam:sambar', prob: CLOSE_PROB - 0.01 }]]) })).toEqual([]);
  });
});

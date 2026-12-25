/**
 * The photo pipeline, exactly as the app runs it, in one place: every harness
 * scores the same code.
 */
import { foodsIn, findCompanions, findMissedCompanions, newBeside, withAmounts } from '@nutrilens/plate-analyzer';
import { createRecognizer, loadFoods } from './node-runtime.mjs';

/** Load the models once and return an `analyse(image)` bound to them. */
export async function createPipeline(recognizerOpts = {}) {
  const engine = loadFoods();
  const { recognizer } = await createRecognizer(recognizerOpts);
  const foodById = (id) => engine.food(id);

  /** @param {{data:Uint8ClampedArray,width:number,height:number}} image */
  async function analyse(image, { companions = true } = {}) {
    const result = await recognizer.recognize(image, { whole: true });
    const items = foodsIn(result, foodById);
    // A dish may come with sides: quadrants first, then smaller tiles for the bowls
    // the quadrants cut in half, the same two passes in the same order as the app.
    if (!result.plate && items.length && companions) {
      const args = { image, mainId: items[0].id, classify: (img) => recognizer.recognize(img), foodById };
      const found = await findCompanions(args);
      const news = newBeside(items, [...found, ...await findMissedCompanions({ ...args, found })], foodById);
      if (news.length) return { items: withAmounts([...items, ...news], result.seen, foodById), result, engine };
    }
    return { items, result, engine };
  }
  return { analyse, engine, recognizer };
}

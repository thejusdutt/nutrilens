/**
 * The photo pipeline, exactly as the app runs it, in one place: every harness
 * scores the same code.
 */
import { foodsIn, isDish, lookAround, newBeside, withAmounts } from '@nutrilens/plate-analyzer';
import { createRecognizer, loadFoods } from './node-runtime.mjs';

/** Load the models once and return an `analyse(image)` bound to them. */
export async function createPipeline(recognizerOpts = {}) {
  const engine = loadFoods();
  const { recognizer } = await createRecognizer(recognizerOpts);
  const foodById = (id) => engine.food(id);

  /** @param {{data:Uint8ClampedArray,width:number,height:number}} image */
  async function analyse(image, { companions = true, minProb } = {}) {
    const result = await recognizer.recognize(image, { whole: true });
    const items = foodsIn(result, foodById);
    // A dish may come with sides: look at the corners, as the app does.
    if (isDish(items) && companions) {
      const found = await lookAround({ image, mainId: items[0].id, look: (img) => recognizer.plainFoods(img), foodById, minProb });
      const news = newBeside(items, found, foodById);
      if (news.length) return { items: withAmounts([...items, ...news], result.seen, foodById), result, engine };
    }
    return { items, result, engine };
  }
  return { analyse, engine, recognizer };
}

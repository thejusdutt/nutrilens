/**
 * @nutrilens/food-recognition
 *
 * Naming food in a photo with one small ONNX model, in the browser or in Node.
 *
 * @example
 * const zeroShot = await ZeroShotFoodClassifier.load(ort, modelBytes, { labels, matrix, dim, logitScale });
 * const camera = new FoodRecognizer(zeroShot, vocab, new DishHead(...), new PlateHead(...));
 * const { top, plate, isFood } = await camera.recognize(photo, { whole: true });
 */
export { ZeroShotFoodClassifier, softmax } from './zero-shot.js';
export { FoodRecognizer } from './recognizer.js';
export { DishHead } from './dish-head.js';
export { PlateHead } from './plate-head.js';
export { SizeHead } from './size-head.js';
export { CloseHead, closerLooks } from './close-head.js';
export { unpackModel } from './unpack-model.js';

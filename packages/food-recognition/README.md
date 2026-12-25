# @nutrilens/food-recognition

Naming the food in a photo and judging how much there is, with one small ONNX model, in the
browser or in Node.

- **`ZeroShotFoodClassifier`** compares a photo with a list of names (CLIP style). The text
  vectors are computed beforehand, so adding a food needs no training.
- **`DishHead`** names the dishes it learned from photos, and leaves the rest to the first.
- **`PlateHead`** lists the plain foods on an everyday plate, and judges the calories,
  protein, carbohydrate and fat of the whole photo.
- **`amounts`** fits usual servings to that judgement.
- **`FoodRecognizer`** runs the model once and asks all of them.

```js
import * as ort from 'onnxruntime-web/wasm'; // or onnxruntime-node
import { DishHead, FoodRecognizer, PlateHead, ZeroShotFoodClassifier } from '@nutrilens/food-recognition';

const zeroShot = await ZeroShotFoodClassifier.load(ort, modelBytes, { labels, matrix, dim: 512, logitScale: 100 });
const camera = new FoodRecognizer(zeroShot, vocab, new DishHead(dishes, dishBytes), new PlateHead(plate, plateBytes));

const { top, plate, seen, isFood } = await camera.recognize(photo, { whole: true });
// plate: [{ id: 'cam:toast', prob: 0.93, grams: 60 }, …] when it is a plate of things
// top:   [{ id: 'masala-dosa', prob: 0.88 }, …]         when it is a dish
```

`vocab` is `[{ id, name, nonFood? }]` in the order of the label vectors. How the model was
trained is in `tools/camera` and `docs/MODELS.md` of the NutriLens repository.

MIT licence (the code; the NutriLens model file has its own terms). Depends on
`@nutrilens/image-preprocess` and your ONNX runtime.

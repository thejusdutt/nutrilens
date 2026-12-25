# The camera model

One file of 7.5 MB (`app/public/models/camera/model.bin`) runs on the device with
ONNX Runtime Web: plain WebAssembly, several threads where the browser allows them. It is
fetched once, from the app's own address, and kept in Cache Storage. Until December 2026
the app downloaded three models of 180 MB together, then two of 85.

## What it is

Apple's **MobileCLIP-S0** (FastViT, 11.4 million weights), of which the upper two thirds
of the weights were trained further for food. It looks at the centre square of a photo at
256 × 256 pixels, once, and returns two things:

| output | what reads it |
|---|---|
| `image_embeds` (512 numbers) | the zero-shot head: compares the photo with the names of 330 foods, and of things that are not food |
| `features` (1,024 numbers) | the dish head and the plate head |

The heads are small layers in `app/public/data`, stored in 8 bits (0.95 MB together):

- **Dish head** (`dishes.bin`): one layer, 563 dishes. Foods it had no photos of are left to
  the zero-shot head by a small learned gate.
- **Close head** (`close.bin`, 36 KB): 35 foods that lie beside others, from chutneys and sambar to
  potato palya, seen from near. It learned from pieces of 947 photos on which every food is
  marked with its place (`tools/camera/marked.txt`, `close.py`).
- **Plate head** (`plate.bin`): 358 plain foods, each there or not, and whether this is one dish or
  a plate of things.
- **Size head** (`size.bin`, 66 KB): calories, protein, carbohydrate and fat of the whole photo, from
  two looks: at its middle, and at all of it squeezed into a square.

The model itself is 45 MB of full-precision numbers. What is downloaded holds of each only how many
steps it lies from zero, and is gzipped: three to four bits for a weight of a large layer
(`tools/camera/pack.py`; opened again by `packages/food-recognition/src/unpack-model.js` in 0.2 s).
The upper layers were trained with their weights rounded that way and lost nothing by it. The
lower ones each got as fine a step as they need. Everything is computed in 32 bits: computing in 8,
the usual way to shrink a model, turns this family's answers to noise.

It runs on ONNX Runtime, built with only the 17 operations it uses (`tools/engine/build.sh`): 1.7 MB instead
of 13.5, 0.5 MB on the wire. The first photo ever takes 5 s on a good mobile connection and 22 s on a
slow one, half of what it took before; a phone also has an eighth of the code to compile.

## From a look to a list

How much of a food there usually is comes from photos too, where enough were judged
(`tools/data/photo-grams.json`): plates hold three samosas, not the one a serving is.

1. Is it one dish or a plate of plain things? The plate head decides, unless the dish head and
   the name alone agree on a dish: the plain foods were learned mostly in Europe, where a dosa
   is a crêpe. And a list whose calories cannot be what the plate looks like gives way to a dish
   that can.
2. **One dish**: its usual serving, moved part of the way to what the photo looks like. With
   it goes what the plate head sees beside it, if people serve that beside such a dish
   (`packages/plate-analyzer/src/beside.js`), and what about twenty closer looks at
   pieces of the photo add (`close-head.js`): a food needs less proof when people have it with such
   a dish. All of it together is then fitted
   as in 3.
3. **A plate**: every food it is sure enough of, in the amounts people usually eat. Then all
   the amounts are changed together, as little as possible, until the foods add up to about
   the calories and macros the whole photo looks like
   (`packages/plate-analyzer/src/amounts.js`).

How much is on the plate was where nearly all of the error lay: with the right foods and
grams the nutrition records come within 7% of what two judges make of an Indian plate, and with
the camera's own grams the plate was 21% off. The size head learned from a reader too large to
ship, which compares a photo with 2,250 judged and 700 weighed ones and sees it with the 72 MB
model as well (`tools/camera/portions.py`). That and the usual amounts brought it to 17%.

Tried, and of no use: more looks at the plate for its size, several small readers voting, and
learning from someone's corrections whether their helpings run large (people differ no more
than chance would have it).

What the person knows takes over from what the camera guesses: an amount they set stays, a
corrected name fits the others again, a weight for the whole plate is divided over the foods to
the gram, and a food logged twice before starts from their own usual amount.

Adding up the usual amounts alone misses whatever was not recognised; judging calories
alone cannot say what they are made of. Together they are better than either.

## How it was trained

`tools/camera/`, on four processor cores, in about eight hours:

```bash
python fetch.py <workdir>       # photos and labels, about 60 GB
python features.py <workdir>    # what the earlier, 72 MB model sees in them (see its header)
python prepare.py <workdir>     # the frozen half of the model, run once over 293,000 views
python train.py <workdir>       # 8 rounds
python train.py <workdir> --again   # 5 more: photos blended, and the larger model's opinions
python heads.py <workdir>       # the small layers, and eval/results/{DISH,PLATE}_HEAD.md
python train.py <workdir> --pack    # 4 more, with rounded weights and the photos that came later
python heads.py <workdir>       # the small layers again, after deleting <workdir>/seen1.npz
python export.py <workdir>      # the 7.5 MB file
python close.py <workdir>       # what lies beside a dish
python portions.py <workdir>    # how much there is
```

It learned from about 130,000 photos: 69,000 of dishes with a name; 38,000 of a Swiss food
diary with every item named; 6,000 taken by 75 people in Spain of what they ate, with
nutritionists' labels; and 19,000 of about 5,000 plates and trays weighed on a scale.

The scales stood in laboratories and canteens, and calories judged from those plates alone
came out a quarter too low on photos of daily life. So 478 of the Spanish photos were
looked at one by one, by Claude, and written down as foods and grams
(`tools/camera/daily-seen.txt`). These are estimates by eye, not weighings, and they are the
one part of the training data that is. With them, the error on people left out of training
fell from 51% to 36%.

The same was done for 1,756 photos of dishes from many cuisines (`tools/camera/world-seen.txt`): the
helping, and what lies beside the dish. Until then dishes came out 27% too low. The usual serving
of all 616 dishes was judged again one by one (`tools/data/servings.tsv`), and eight estimates in
the dish library that had left out the broth or the like were corrected
(`tools/data/library-fixes.json`). Then all 896 records the camera can name were read by one careful reader for
every macro and the main vitamins and minerals, and what looked wrong was checked by a second:
54 records were corrected, each with its reference (`tools/data/record-fixes.json`), and eleven were added
(`library-additions.json`). Four dishes that had no photos got some: plain dosa, dal, vada
pav and malai kofta.

## Licences

Before any commercial use, these need a second look or a replacement:

| part | licence |
|---|---|
| MobileCLIP-S0 and S2 weights | Apple's model licence: research, not commercial |
| Food diary photos (MyFoodRepo / Food Recognition, a copy on Hugging Face) | none stated on the copy |
| Food500Cap, Vietnamese and Malaysian dishes | none stated |
| Food Portion Benchmark | CC BY-NC 4.0 |
| FoodNExTDB (AI4Food, a copy on Hugging Face) | MIT stated on the copy |
| Nutrition5k, Indian dishes | CC BY 4.0 |
| ONNX Runtime, our build in `tools/engine` | MIT, © Microsoft |
| Indian foods in 15 classes (bharat-raghunathan/indian-foods-dataset) | CC0 |
| Indian cuisine photos (Dashyash/indian_cuisine_dataset), nine hundred of them looked at | none stated |

No photo ships with the app. The code in this repository is MIT; the model file is not.

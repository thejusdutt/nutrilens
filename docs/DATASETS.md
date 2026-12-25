# Dataset Documentation

## Nutrition source: USDA FNDDS 2021-2023 (Survey Foods)

- Download: FoodData Central "Survey (FNDDS)" CSV, release 2024-10-31
  (`tools/fetch-assets.sh` → `tools/data/fndds.zip`, 3.3 MB).
- 5,432 *as-consumed* foods × 65 nutrients + household portion weights.
- Public domain (U.S. Government work).
- Why FNDDS over Foundation/SR Legacy/Open Food Facts/CIQUAL: it describes
  **prepared dishes** (pizza, biryani, curries, sushi) rather than raw
  ingredients or branded packages, includes portion weights (feeds our portion
  priors), and is small enough to process in seconds. See RESEARCH.md §7.

### Curated mapping

`tools/vocabulary.mjs` defines 238 canonical foods; each carries one or more
FNDDS query strings. `tools/build-nutrition-db.mjs` resolves them with a scored
matcher (all-token substring match; prefers exact description, shorter
descriptions, and `NFS`/`NS as to` generic entries) and writes
`tools/data/mapping-report.txt` — one line per food with the matched FNDDS
description and kcal/100 g for human review. Spot-checked values: pizza 266,
white rice 129, banana 97, biryani 104, dosa 210 kcal/100 g — all consistent
with USDA reference values.

Those are the numbers the *mapping* produces. A later build step may correct
one before it ships: FNDDS survey rows for composed dishes are often thinner
than the dish as it is served, and biryani leaves this stage at 104 kcal/100 g
and ships at 183. See `docs/claude-nutrition.md` for how a correction is made
and recorded.

Known imperfect proxies (documented deliberately rather than silently):
`gulab-jamun → Barfi (Indian dessert)`, `takoyaki → Octopus/Fritter`,
`spring-roll-fresh → Egg roll, meatless`, `cannoli → Cream puff`. FNDDS has no
closer entries; the proxy is the nearest culinary/nutritional neighbour.

## Nutrition source: USDA SR Legacy (2018) and the rest of FNDDS

`tools/build-usda-foods.mjs` packs every FNDDS food the camera list does not
already use, plus SR Legacy's single ingredients (raw lentils, flours, spices),
into `app/public/data/usda-foods.json`: about 11,500 foods, 0.75 MB compressed.
Values are USDA's to the digit, and a nutrient USDA has no figure for stays empty.
SR rows for one brand's product are left out: a barcode is the better source.
Public domain.

## Training photos for the camera

Fetched by `tools/camera/fetch.py`. No photo ships, only what was learned from them. What
their licences allow: [MODELS.md](MODELS.md#licences).

| set | used for | photos |
|---|---|---|
| Food500Cap (ISIA Food-500) | world dishes | 25,000 |
| Vietnamese, Indian, Malaysian dishes; Food-101 validation split | dishes | 53,000 |
| fruit, vegetables, everyday foods | dishes | 4,500 |
| Two sets of Indian food (15 labelled classes, CC0; 15,000 without labels, of which about 900 were looked at) | dosa, dal, vada pav, kofta, chutneys | 4,900 |
| Food Recognition 2022 (MyFoodRepo, a Swiss food diary) | the plain foods on a plate | 42,000 |
| FoodNExTDB (AI4Food), labelled by nutritionists | the same, in Spain | 9,000 |
| Nutrition5k, Flavoria, Food Portion Benchmark | weight, calories, macros from a scale | 24,000 |

The counts include the photos kept back for tuning and testing, about a sixth.

## Photos the camera is judged on

Never trained on, near copies removed:

- 9,017 dish photos, from the same collections as the training ones;
- 3,791 food diary photos with every item named;
- Nutrition5k plates (Google Research, CC BY 4.0): every ingredient weighed;
- 113 photos drawn at random from FoodNExTDB, in two halves, with calories and macros
  estimated by eye (`eval/daily-truth.json`). The photos the same person took just before
  and after are kept out of training too, and 22 people altogether;
- 124 dishes from many cuisines (`eval/world-truth.json`), estimated by eye;
- 116 Indian plates with everything beside them (`eval/sides-truth.json`), judged twice;
- 335 more photos of FoodNExTDB, from the 22 people who are in no training (`eval/everyday-truth.json`);
- 85 photographed plates from 13 cuisines, most of them Wikimedia Commons photos listed with
  their licences in `eval/web-sources.json` and fetched by `node eval/fetch-web-set.mjs`.

## What we did not use

- Fruits-360: studio pictures on white, which would flatter fruit.
- MM-Food-100K: 100,000 phone photos with portions and exactly what is missing here, but for
  non-commercial use and on a server this project's build machine may not reach.

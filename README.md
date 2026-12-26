# NutriLens: offline photo calorie counter and food diary

**Take a photo of what you eat and see its calories, macros and 30 nutrients, all on your phone.**
A complete food diary with a camera that needs no server: photos, barcodes and the diary
never leave the device. There is no account and no telemetry, and once installed the app
makes no network request at all (`app/test/no-network.test.js` fails the build if shipped
code names another origin).

**Try it: https://nutrilens-e4o.pages.dev**

It covers what MyFitnessPal's free and Premium versions can do offline; the
feature-by-feature table, with the test behind each row, is
[docs/MFP_PARITY.md](docs/MFP_PARITY.md).

## The camera

One model of **7.5 MB**, downloaded once when the photo screen first opens. After that a photo is read in
0.1 seconds, and what lies around the dish in 1 to 2 more (Chrome on a laptop; no phone has been timed). It does three things in one look:

- **names dishes**: 563 learned from photos, about 75 more from their name alone
- **lists the plain things on an everyday plate**: 358 of them, toast and half a banana included
- **looks closer around a dish**: the chutney, sambar and potato palya beside a dosa, the tea beside a samosa
- **judges how much there is**: calories, protein, carbohydrate and fat of the whole photo,
  to which the amounts of the listed foods are then fitted

How right is it? Measured on photos kept out of training:

| | the 85 MB camera before it | this one |
|---|---|---|
| 57 photos of what people ate, against a careful look: calories off by | 49% | **31%** |
| the same: protein, carbohydrate, fat | 56%, 59%, 71% | **39%, 45%, 51%** |
| the same: within 25% or 50 kcal | 26 of 57 | **34 of 57** |
| 150 canteen plates weighed on a scale: calories off by | 58% | **25%** |
| Naming one dish out of 563 (9,017 photos), first guess / first five | **78%** / 94% | 72% / 91% |

And 124 dishes from Indian, Malaysian, Vietnamese and many other kitchens, against a careful look at each
([WORLD_PHOTOS.md](eval/results/WORLD_PHOTOS.md)): 76% named right (Indian 97%), calories off by 21%, 89 of 124
within 25% or 50 kcal, 25 of 38 sides found. On 116 Indian plates no training saw, against two looks that knew nothing of each other,
it finds 245 of 323 foods, sides included, and calories are 21% off; the two looks themselves differ by 10%
([SIDES_PHOTOS.md](eval/results/SIDES_PHOTOS.md)). The first test flatters a little, because the camera learned portions from looks by the same eye.

**One photo gives an estimate, not a measurement.** It finds what is on the plate well and
how much of it only roughly. Misses above and below cancel out: added up over as many photos as
people take in a day, calories on 335 photos of 22 people the camera never saw are 35%
off one by one and 4% off all together ([EVERYDAY_PHOTOS.md](eval/results/EVERYDAY_PHOTOS.md)).

To come closer (on the weighed plates made of foods the app has records for):

| | calories off by | vitamins and minerals |
|---|---|---|
| the photo alone | 25% | 45% |
| + put wrong names right (one tap each) | 27% | 52% |
| + "I weighed it": one number for the whole plate | **17%** | **18%** |
| every food weighed | **9%** | the reference itself |

The last line is not zero because the same food differs from kitchen to kitchen. The app also learns: once you have logged a
food twice, it starts from the amount you usually have. More in
[DAILY_PHOTOS.md](eval/results/DAILY_PHOTOS.md), [WEIGHED_PLATES.md](eval/results/WEIGHED_PLATES.md),
[PLATE_HEAD.md](eval/results/PLATE_HEAD.md) and [DISH_HEAD.md](eval/results/DISH_HEAD.md); how it
was made in [docs/MODELS.md](docs/MODELS.md).

## What else is in it

- **The diary** — meals, serving sizes with a serving count, one-tap repeats from
  Recent/Frequent, quick add, edit-in-place, copy a meal to another day, logging
  streaks, notes, and "complete this entry" with a five-week weight projection.
- **Barcode scanning** — own EAN-13/EAN-8/UPC-A decoder (`packages/barcode`), with
  the native `BarcodeDetector` used when present. Products come from a bundled
  table of the 134k most-scanned Open Food Facts products (3.9 MB gzipped).
  It answers 59.6% of all scans of barcoded products in the export (India 71%,
  UK 69%, Germany 62%, US 40%); rejected products count as misses in that
  figure. It is column-packed typed arrays, not JSON: opening it takes ~50 ms
  and a lookup under 1 µs. Every product passes the same mapper the app uses
  plus an Atwater gate (`packages/off-food/src/plausible.js`: stated kcal must
  match 4P+4C+9F+7·alcohol within 15%, under either the US or EU way of
  counting fibre), which drops ~147k crowdsourced rows with a kJ figure in the
  kcal box or per-serving values in per-100 g fields. A product outside the table is created once from its label
  and found locally after that. Rebuild: `npm run build:barcodes` (see below).
- **Your own food** — create foods from a nutrition label, save reusable meals,
  and build recipes that divide into servings.
- **Exercise** — MET database (2011 Compendium) with the ACSM energy formula,
  cardio and strength, credited back to the day's calories.
- **Dashboards** — calories by meal, macro split, every nutrient against its
  target, day or week; weight and calorie trends over 30/90/365 days.
- **Breadth without going online** — a further 1,889 dishes from 26 cuisines and food
  groups, shipped as static JSON and labelled "Estimate". Their macros were computed at
  build time by two Claude models that cross-check each other; their vitamins and minerals
  are summed from an ingredient recipe over USDA measurements, and the error of that is
  published per nutrient ([MICROS_ACCURACY.md](eval/results/MICROS_ACCURACY.md)). Nothing
  calls a model at runtime.
- **Your diary is one CSV file** — `nutrilens.csv` is written after every change and read when
  the app opens, and what it says wins: change a figure in a spreadsheet and the app follows.
  A row per day with its totals, a row per food with calories and 30 nutrients, then exercise, your own
  foods, recipes and goals. Save a copy, open it on another phone, or add someone else's to
  yours. Where the browser allows (Chrome, Edge) it can live in your own files, always up to
  date. It is never sent anywhere. `npm run test:file` holds all of this.
- **Quick to open** — the diary is on screen after 0.14 MB: 1.6 s on a slow 4G connection
  and 2.7 s on 3G (Chrome, throttled network and CPU). The full food list and the offline
  copy load behind it.
- **Search that takes a sentence** — "2 eggs", "150g rice", "anda", "dahi"; one tap logs a
  serving a person would recognise.
- **Honest totals** — when a logged food has no figure for a nutrient (a barcode label, a
  quick add), the day's total is marked "≥" and the foods are named, instead of counting
  the gap as zero.
- **Nutrition from USDA** — about 11,800 foods and ingredients with up to 31 nutrients each.
  The camera's dishes come from FNDDS 2021-2023; dishes it only lists in a form nobody eats
  are composed from its rows, and a test recomputes every value from the source files.
- **An app without a store** — installable, works offline, camera, upload, paste or drop,
  light and dark.
- **Ten reusable MIT libraries** under `packages/`, each with a small API and unit tests. An
  eleventh, `claude-nutrition`, is used at build time only.

**Live:** https://nutrilens-e4o.pages.dev (Cloudflare Pages). Every change on `main` is tested,
built and published by `.github/workflows/deploy.yml`; it needs the repository secret
`CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit). Afterwards, does it still open offline?

```bash
node eval/offline-test.mjs https://nutrilens-e4o.pages.dev
```

## Quick start

```bash
npm install
npm run dev                        # http://localhost:5199
npm run build && npm run preview   # production build, served locally
```

Everything the app needs is in the repository. `npm run fetch-assets` gets what is needed
to rebuild the food data or train the camera (about 600 MB).

Any static host will do. Serve with `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` for threads (without them the camera is
slower, not broken); camera and offline use need HTTPS or localhost.

### Rebuilding the barcode table

```bash
curl -L -o tools/data/off-food.parquet   https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main/food.parquet  # 7.8 GB
npm run build:barcodes     # extract (pyarrow, ~30 min) + rank, gate, pack (~2 min)
```

`--budget-mb` trades size for coverage; the build prints the coverage it reached. 4 MB is
the default. The data is © Open Food Facts contributors under ODbL 1.0, and the derived
table carries the same licence.

## Repository layout

```
packages/
  food-recognition/    the camera: model, dish names, plain foods, amounts
  plate-analyzer/      from what the camera says to a list of foods; side dishes
  image-preprocess/    photo resizing and tensors (no dependencies)
  nutrition-engine/    offline nutrition lookup: scaling, %DV, search, ranges
  diary/               serving maths, day totals, streaks, projections
  exercise-db/         MET activity table + ACSM energy expenditure
  barcode/             EAN-13/EAN-8/UPC-A encoder + scanline image decoder
  off-food/            Open Food Facts product → food record, packed barcode table
  charts/              dependency-free SVG charts
  claude-nutrition/    build time only: compute a dish, cross-verify, adjudicate
app/                   the PWA (Vite, vanilla ES modules, inference in a Web Worker)
tools/                 build-time pipelines; tools/camera trains the camera
eval/                  benchmarks and browser tests; eval/results holds their reports
docs/                  architecture, models, datasets, testing, design, research
```

## Tests

```bash
npm test                       # about 350 unit tests, every shipped USDA value traced to its source
npm run test:tracker           # every diary flow end to end
npm run test:parity            # MyFitnessPal parity, feature by feature
npm run test:nutrition-ui      # the numbers on screen against an independent calculation
npm run test:file              # the CSV diary: open, merge, replace, undo
npm run test:mobile            # as two phones: touch, camera, layout, a phone that refuses threads
npm run test:smoke             # a photo through the built app
npm run test:offline           # install, cut the network, use everything; takes a URL too
npm run test:offline-failures  # lost downloads, a failed update, a full disk
npm run test:vision            # dish names and calories on 85 photographed plates
```

## Privacy and disclaimer

Photos and barcodes never leave the device; there is nothing to send them to. Nutrition
values are estimates from USDA reference data and one photo: information, not medical advice.

## Licences

Code: MIT. **The camera model is for non-commercial use**: it continues from Apple's
MobileCLIP-S0, whose weights carry a research licence, and learned from photo sets some of
which are non-commercial or state no licence ([docs/MODELS.md](docs/MODELS.md#licences)).
Data: USDA FoodData Central (public domain); barcode table: Open Food Facts (ODbL 1.0).

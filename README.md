# 🍽️ NutriLens

**A production-quality, fully offline food tracker with on-device recognition.**
A complete food diary — search, barcode scan, serving sizes, custom foods,
recipes, exercise, weight and a nutrition dashboard — plus the part no other
tracker does locally: photograph a plate and get every dish, its portion and its
full micronutrient profile. Photos **and barcodes** are resolved **100% on your
device**. There is no backend, account, or telemetry, and after install the app
makes no network requests at all: `app/test/no-network.test.js` fails the build
if shipped code names another origin, and the tracker e2e counts every request
that leaves localhost (it must be zero).

It covers MyFitnessPal's free and Premium features that can work offline —
units (kg/lb, cm/in, kcal/kJ), gram macros, goals by weekday and by meal, meal
names, net carbs, nutrient goals, quick-add macros, multi-day logging, food
times, fasting, workout routines, food analysis, CSV export and a printable
report — and states which it does not and why (sharing, partner sync, meal
plans, reminders). The feature-by-feature table, with the test behind each
row, is [docs/MFP_PARITY.md](docs/MFP_PARITY.md).

![pipeline](docs/img/pipeline.svg)

## What the camera can name

Since December 2026 a classifier trained for this app (the *dish head*, 2 MB) names whole
photos from about 640 foods instead of 260. On 9,017 photos kept out of training,
near-copies included ([DISH_HEAD.md](eval/results/DISH_HEAD.md)):

| Photos | before, top-1 / top-5 | now, top-1 / top-5 |
|---|---|---|
| All | 32.4% / 37.5% | **78.1% / 93.9%** |
| World dishes | 14.0% / 18.0% | **68.4% / 91.3%** |
| Indian | 45.3% / 52.7% | **91.6% / 97.8%** |
| Fruit, vegetables, everyday foods | 32.8% / 38.6% | **90.9% / 96.9%** |
| Food-101 | 92.2% / 98.7% | 90.5% / 97.4% |

"Before" is low mostly because the dish was not on the camera's list. It also carried a
93 MB Food-101 classifier that the dish head has replaced: the models to download went
from 180 MB to 85, and in Chrome on the same machine the first photo went from 7.0 s to
1.6, a later one from about 0.6 s to 0.3, and a dish with all its sides from 5.5 s to 2.8.

**Naming a dish is not weighing it.** On 150 canteen plates weighed on a scale, most of
them several foods, calories from the photo are off by 58% on average
([WEIGHED_PLATES.md](eval/results/WEIGHED_PLATES.md)). For numbers to rely on, weigh the
food and enter the grams.

## Does the number match what a person sees?

*The tables in this section were measured before the dish head and need the Wikimedia
photos to repeat. On the 14 other photos dishes named go from 76% to 83% and the
mean calorie error from 9.0% to 5.7%.*

That is the only question a food tracker is judged on, so it has its own
benchmark: `npm run test:vision` runs the shipped pipeline end to end over 85
photographed plates and scores the dish names and the calories against what a
careful human reader says is on them (`eval/vision-truth.json`). 20 are the
original set; 65 were added in September 2026 — 63 Wikimedia Commons photos
across 13 cuisines, listed with their licences in `eval/web-sources.json` and
re-fetched by `node eval/fetch-web-set.mjs`, plus two copies of one user
photo. A full run
rewrites [eval/results/VISION_BENCH.md](eval/results/VISION_BENCH.md), so the
published numbers are always the ones the current code produces.

A photo is read as **one main dish**, named from the whole frame. Then, if that
dish has usual sides (sambar and chutney with idli or dosa, fries with a burger,
rice with rajma), the photo is checked for them, and only for them
(`packages/plate-analyzer/src/companions.js`), in two passes shown as they
finish: the four quadrants first, then the eight outer tiles of a 3×3 grid for
bowls the quadrant lines cut in half, at a stricter cut-off. Chutneys are
counted by colour, so a plate with a white and an orange bowl logs two, and one
bowl read two ways logs one. The main dish is on screen in about a second;
sides join it when found. Splitting the whole plate into separate items is
still a button, not the default.

| 39 photos (before the world-cuisine set) | main dish + sides (default) | main dish only |
|---|---|---|
| Calories inside the accepted band | **32 / 39** | 20 / 39 |
| Mean calorie error | **9.1%** | 16.1% |
| Dishes named correctly | **80.6%**¹ | 60.3% |
| **Dishes invented that were not there** | **6** | 6 |

**By cuisine, all 85 photos** (the shipped default; totals: kcal in band
67/85, mean calorie error 6.5%, dishes named 82.3%, 13 invented):

| cuisine | photos | kcal in band | main dish right | invented |
|---|---|---|---|---|
| original set (Indian, American, mixed) | 39 | 32 | 34 | 6 |
| Japanese | 6 | 5 | 5 | 1 |
| Korean | 5 | 5 | 5 | 1 |
| Thai | 5 | 5 | 5 | 0 |
| Vietnamese | 3 | 2 | 2 | 1 |
| Middle Eastern | 5 | 3 | 5 | 0 |
| Mexican | 5 | 1 | 3 | 2 |
| Italian | 5 | 4 | 5 | 0 |
| Chinese | 5 | 4 | 5 | 0 |
| Ethiopian, West African, Latin American, European | 7 | 6 | 5 | 2 |

Twenty-two dishes were added to the camera for this set (bulgogi, japchae,
kimbap, tteokbokki, kimchi, som tam, mango sticky rice, tom yum, green curry,
banh mi, tabbouleh, shakshuka, pita, jollof rice, doro wat, injera, moussaka,
goulash, feijoada, pierogi, arepa, tortilla chips) — main dishes and their usual
sides only, because adding all 1,744 library dishes was measured and rejected
(branch `vocab-expansion-1744`: every label is available to every object in a
frame). The original 39 photos give the same result before and after.

What still goes wrong on these cuisines, measured:

- **The main dish is misnamed as a Food-101 look-alike** (bulgogi → chicken
  curry, moussaka → French onion soup, burrito → huevos rancheros, arepa →
  grilled salmon, tempura → pakora, fresh summer rolls → fried spring rolls).
  The fusion weights the Food-101 classifier at 0.72, and a dish it was never
  trained on cannot outvote a lookalike it was. Fixing that needs retraining,
  not prompts. One tap on the dish name corrects it.
- **Counts are not portions.** A photo of three tacos, fourteen falafel or a
  whole pizza is weighed at one typical serving, so Mexican and Middle Eastern
  plates read low. The portion stepper corrects it.

The side-dish passes invent nothing: all 6 invented dishes are the main dish
itself being misnamed, and they are the same 6 with the passes on or off. They
cost time — up to 12 extra classifications when the main dish has a side list —
and the app hides that by showing the main dish first and each pass as it
finishes. In Chrome on a laptop (`npm run test:sides`): the main dish at 0.7–0.8 s, quadrant sides at about 4–5 s (measured before the tile pass was added), and both passes done by about 10 s. Node
benchmark times move too much with machine load to quote (the same code has
measured 4 s and 13 s median).

Both cut-offs (0.2 for quadrants, 0.25 for tiles) are set on these same
photos, so the margin is what they show and no more. What was tried and
dropped, each for a measured reason:

- **Quadrant cut-off 0.12**: a chutney at 0.127 came and went when one photo
  was re-saved.
- **Tiles alone at 0.2**: six photos changed their sides between re-encodings,
  and on one, three of five copies logged a tomato chutney that is not there
  (the sambar bowl, 0.20–0.23). As a second pass at 0.25, replayed over all 39
  photos × 5 re-encodings, they add 8 real sides and nothing that is not there.
- **Adding up a colour's chutney scores**: kept an orange bowl the model splits
  between peanut and tomato, but turned a white coconut bowl orange elsewhere.

The opt-in split path, measured on the original 20: 16/20 in band, 4.1% mean
calorie error, 85.0% of dishes named, 16 invented dishes, 11.7 s a photo.

¹ A thali of five where the main dish and two sides are found scores 3/5.
Anything missed is one tap on "Add a dish".

The split path is better on every measure and worse to use. Its extra dishes are
scored 0.26–0.99 confident against 0.40–1.00 for real ones, so no threshold can
separate them — they have to be spotted and deleted by the person logging.
Naming one dish makes that failure impossible rather than filtered.

One image file gives the same dishes and the same calories on every run, and
every photo is analysed at one fixed resolution (`ANALYSIS_SIDE`, 1280 px) so
the framing handed to the models never depends on the camera.

**Stable across copies of the same photograph**, which it was not: re-encoding a
picture as PNG rather than JPEG — a change no eye can see — used to move the
answer by up to 67%, because portions were scaled by a segmentation mask that
swung 6.5× under that noise. Portions are now the food's own typical serving and
nothing is segmented on the default path. `npm run test:stability` re-encodes
every benchmark photo five ways and fails the build if a portion moves, or if
more photos change their main dish (known: 3) or their side dishes (known: 2)
than today.

34 of the 39 give an identical answer every time, side dishes included. Three
change *main dish name* — `biryani`/`poha`,
`kung-pao-chicken`/`general-tso-chicken`, and `caesar-salad`/`beef-carpaccio` on
a collage — near ties in the classifier, where noise picks the winner. Two
change a *side dish*, and in both the side is really on the plate: the user's
masala dosa gets its coconut chutney on 2 of 5 copies, and a paper dosa gets its
chutney on 1 of 5, both close to the tile pass's cut-off. These are real
remaining defects, pinned by the gate so they cannot grow. See
[eval/results/VISION_BENCH.md](eval/results/VISION_BENCH.md).

Benchmark time per photo in Node moves a lot with machine load (the same code has measured 3.9 s and 11.8 s median); the in-browser numbers above are the ones a user sees.

Before the accuracy rebuild, on the 19 plates that existed then: 10/19 inside
the band, 13/19 within 25%, 31.7% mean calorie error, 54.7% of dishes named,
26 invented.

What moved the numbers, in order of size:

1. **Plate detection was always "certain".** Confidence came from counting
   edge inliers against the rim's circumference, which saturates on any busy
   food photo — a collage with no plate in it scored 1.0 and got priced with a
   26 cm ruler. It now measures *angular coverage*: how much of the rim is
   actually evidenced, all the way round.
2. **Portions are anchored to the food's own typical serving** and moved by a
   bounded factor from how large the helping looks, rather than computed from
   area outright. A bowl rim and a dinner plate both fit an ellipse but differ
   2.6× in area, and that is how a naan became 22 g and half an omelette 605 g.
3. **A region crop is a weak classifier input; the whole photo is a strong
   one.** One corner of a dosa really does look like tempura. Region labels are
   now re-ranked under the whole-image distribution.
4. **One dish, one diary line.** Regions that resolve to the same food — or
   that touch and largely agree about what they are — merge, which fixed both
   "Dosa 24 g + Dosa 86 g" and the plate that was two stir-fries.
5. **The plate detector used `Math.random()`**, so the same photo gave
   different calories on every analysis. It is seeded now.

## Measured accuracy (see eval/results/ACCURACY_REPORT.md)

Measured 2026-07-17, against the 231-food vocabulary of that release.

| | Food-101 val subsample (2,523 imgs) | Extended Indian set (259 imgs) |
|---|---|---|
| **Fused top-1 (shipped)** | **90.4%** | **81.1%** |
| Fused top-5 | 98.4% | 96.5% |
| False "not food" rate | 0.1% | 0.0% |
| Calibration (ECE) | 0.015 | – |

Fusion beats the fine-tuned classifier alone (90.2%) on its own turf *while*
recognizing hundreds of foods outside its training set.

### Per-cuisine (Food-101 slice + dedicated Wikimedia Commons / HF sets)

| Cuisine | images | top-1 | top-5 |
|---|---|---|---|
| Japanese | 175 | 92.6% | 99.4% |
| Korean | 25 | 96.0% | 100% |
| Thai | 25 | 96.0% | 100% |
| Vietnamese | 25 | 100% | 100% |
| Chinese | 234 | 77.8% | 95.3% |
| Indian | 369 | 76.7% | 95.4% |
| Spanish | 125 | 72.8% | 92.0% |
| Mexican | 277 | 70.0% | 87.4% |

Cuisines dominated by zero-shot-only classes (no Food-101 coverage) score
lower on top-1 but stay strong on top-5 — the UI surfaces the top-5
suggestions, so a one-tap correction covers most misses. Hardest classes are
visually ambiguous by nature (enchiladas vs. huevos rancheros, refried beans,
biryani vs. pulao); see the per-class table in the report.

## Highlights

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
- **Recognition** — a dish classifier trained for this app (559 foods, 2 MB) on top of
  MobileCLIP-S2, whose open-vocabulary head covers the foods it had no photos of, finds
  side dishes and rejects photos that are not food. One model run per look; 85 MB to
  download, once.
- **Portion estimation** — SlimSAM segmentation + a custom RANSAC plate-ellipse
  detector turn mask area into grams with explicit uncertainty; always
  user-adjustable (slider + FNDDS household measures).
- **Nutrition** — about 11,800 USDA foods and ingredients with up to 31 nutrients each. The
  camera's own dishes come from FNDDS 2021-2023: 260 foods × 31 nutrients (energy,
  macros, 9 minerals, 11 vitamins, choline, cholesterol, fatty-acid classes), %DV,
  ranges. Dishes FNDDS only lists in a form nobody eats (caesar salad *without*
  dressing) are composed as mass-weighted mixtures of FNDDS rows, so every
  value still traces to USDA data — and the provenance test recomputes the
  recipe to prove it.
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
- **PWA** — installable, offline-first service worker, camera/upload/drag-drop/
  paste, tap-to-refine multi-dish flow, IndexedDB storage, CSV export, dark mode.
- **All inference in a Web Worker** on ONNX Runtime Web (multi-threaded
  WASM, with a single-thread fallback).
- **Eleven reusable MIT libraries** under `packages/` — each with a clean API,
  JSDoc and unit tests, publishable independently. A twelfth,
  `claude-nutrition`, is build-time only and not published.
- **Automated evaluation** — reproducible accuracy/calibration/latency reports
  on the Food-101 validation split + an extended Indian-food set, running the
  *identical* library code in Node.

**Live deployment:** https://nutrilens-e4o.pages.dev (Cloudflare Pages, free tier).
Files over Pages' 25 MiB cap are chunked at build time by `tools/split-models.mjs`
and reassembled client-side. Deploy updates with:

```bash
npm run build && node tools/split-models.mjs
npx wrangler pages deploy app/dist --project-name nutrilens
node eval/offline-test.mjs https://nutrilens-e4o.pages.dev   # does it still open offline?
```

## Quick start

```bash
npm install
npm run fetch-assets       # models + USDA data (~600 MB; most of it build-time only)
npm run build:db           # FNDDS → app/public/data/nutrition-db.json
npm run build:embeddings   # MobileCLIP label embeddings (text tower runs at build time only)
node tools/make-icons.mjs  # PWA icons

npm run dev                # http://localhost:5199
npm run build && npm run preview   # production build + local serve
```

**Serving requirements:** any static file host. Serve with
`Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` to unlock multi-threaded WASM
(the app still works single-threaded without them). HTTPS (or localhost) is
required for camera + service worker.

### Install as an app

Open the site in Chrome/Edge (desktop or Android) → "Install NutriLens".
First analysis downloads the models with a progress bar (~75 MB for the first photo, ~90 MB in all, cached
permanently); Settings → *Download all models* prefetches everything explicitly.
The barcode table (~4 MB) downloads in the background on the first visit.
After that: fully offline.

### Rebuilding the barcode table

```bash
curl -L -o tools/data/off-food.parquet   https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main/food.parquet  # 7.8 GB
npm run build:barcodes     # extract (pyarrow, ~30 min) + rank, gate, pack (~2 min)
```

`--budget-mb` trades size for coverage; the build prints the coverage it
reached. 4 MB is the default. The data is © Open Food Facts contributors under ODbL 1.0, and the
derived table carries the same licence.

## Repository layout

```
packages/
  image-preprocess/    RawImage ops + tensors + CV primitives (0 deps, isomorphic)
  food-recognition/    CLIP zero-shot head + trained dish head (optional closed-set fusion)
  food-segmentation/   SlimSAM wrapper + pure-JS mask utilities
  portion-estimator/   RANSAC plate-ellipse scale reference + area→grams model
  nutrition-engine/    offline nutrition DB engine (scaling, %DV, search, ranges)
  claude-nutrition/    build-time only: compute a dish, cross-verify, adjudicate
  diary/               serving maths, day totals, streaks, projections, CSV export
  exercise-db/         MET activity table + ACSM energy expenditure
  barcode/             EAN-13/EAN-8/UPC-A encoder + scanline image decoder
  off-food/            Open Food Facts product → food record (unit-corrected),
                       plus the packed barcode table codec (pack.js)
  charts/              dependency-free SVG donut/bar/column/line charts
  plate-analyzer/      region proposals → named dishes with masses (multi-dish logic)
app/                   the PWA (Vite, vanilla ES modules, Web Worker inference)
  src/today.js         diary screen        src/logfood.js    add-food flow
  src/nutrition-view.js dashboards         src/progress-view.js weight & trends
  src/foods.js         one lookup over USDA + your foods + products + recipes
  src/readout.js       tick scales — the signature chart element
  src/icons.js         the drawn icon set (the only place an icon path lives)
tools/                 build-time pipelines: asset fetch, FNDDS→DB, embeddings, icons
eval/                  dataset fetch + evaluation harness + report generation
docs/                  research, architecture, models, datasets, testing, compat, design
```

## Tests & evaluation

```bash
npm test                   # 413 unit tests across all packages (vitest), including:
                           #  · every per-100 g value traced back to the FNDDS CSVs
                           #  · every food × nutrient × 11 portion sizes recomputed
npm run test:parity        # MyFitnessPal parity, feature by feature: 101 checks,
                           #   fresh profile, network blocked, clock frozen
                           #   (see docs/MFP_PARITY.md for the feature table)
npm run test:vision        # dish names + calories vs human ground truth on 39
                           #   photographed plates (the "does it match" benchmark)
npm run test:sides         # the side-dish passes in the browser, with timings
npm run test:nutrition-ui  # rendered kcal/macros/micros/%DV vs an independent
                           #   oracle, across 12 foods, plate totals and the diary
npm run test:tracker       # every tracker flow end to end: goals, serving-size
                           #   logging, editing, quick add, custom foods, recipes,
                           #   barcode, exercise, habits, copy-day, dashboard
npm run test:mobile        # the app as two phones: touch, camera, layout, an unreadable
                           #   photo, a phone that refuses threads
npm run test:smoke         # end-to-end PWA test in headless Chrome
npm run test:offline       # install, cut the network, then use every screen, a photo
                           #   and a barcode; takes a URL to check the live site
npm run test:offline-failures  # lost downloads, a failed update, a full disk: does it
                           #   still open, and say something true?
npm run eval:fetch         # Food-101 val subsample (25/class) + Indian food set
npm run eval               # run both heads over every image (Node, same code as browser)
npm run eval:report        # ACCURACY_REPORT.md + PERFORMANCE_REPORT.md + fusion sweep
```

See [eval/results/VISION_BENCH.md](eval/results/VISION_BENCH.md) for the
per-photo scores behind the table above,
[docs/RESEARCH.md](docs/RESEARCH.md) for why each model/database/runtime was
chosen, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the system design,
[docs/DESIGN.md](docs/DESIGN.md) for the palette, type, icon and layout rules,
and [eval/results/](eval/results/) for the generated reports.

## Privacy & disclaimer

Photos and barcodes never leave the device; there is nothing to send them to.
Nutrition values are
estimates derived from USDA reference data and single-image portion approximation
— informational, not medical advice.

## Licenses

Code: MIT. Models: MobileCLIP-S2 (Apple AML, via
Xenova ONNX export), SlimSAM (MIT/Apache-2.0). Data: USDA FoodData Central
(public domain), Food-101 (research dataset, evaluation only).

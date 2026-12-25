# NutriLens Architecture

```
┌──────────────────────────── the browser, no server ───────────────────────────┐
│  page (app/src)                          web worker (inference-worker.js)     │
│  photo → toRawImage (1280 px)  ────────► the camera model, one look           │
│                                           ├ dish head    what dish is it?     │
│  foodsIn → amounts → plate card ◄──────── └ plate head   which plain foods,   │
│  NutritionEngine: calories, macros,                      how much in all?     │
│    30 nutrients, %DV                                                          │
│  diary in IndexedDB ⇄ nutrilens.csv                                           │
│                                                                               │
│  service worker: the app shell, cache first                                   │
│  Cache Storage: camera model (13 MB), barcode table (4 MB)                    │
└───────────────────────────────────────────────────────────────────────────────┘

At build time, never shipped:
  FNDDS CSV ──build-nutrition-db──► nutrition-db.json (260 foods × 31 nutrients)
  FNDDS + SR Legacy ──build-usda-foods──► usda-foods.json (11,500 more foods)
  recipes × SR Legacy ──build-library-micros──► nutrition-library.json (1,889 dishes)
  foods.txt ──build-plate-foods──► plate-foods.json (291 plain foods → a USDA record each)
  photos ──tools/camera──► the camera model, dishes.bin, plate.bin
  food names ──build-embeddings──► label-embeddings.bin
```

## The camera

What the model is, how a look becomes a list of foods with amounts, and how it was trained:
[MODELS.md](MODELS.md). Three decisions shape the code:

- **One look, no outlines.** Earlier versions cut the photo into regions, named each and
  measured its area. That invented dishes nobody could see, moved portions by up to 67% when
  a photo was merely saved again, and cost 14 MB and ten seconds. A model that has learned to
  list what is on a plate needs none of it.
- **A dish or a plate.** "Masala dosa" is one entry with its own nutrition; "toast, ham and
  half a banana" is three. A photo is read as whichever it looks more like, and "Add another
  food" or a tap on the photo turns the first into the second.
- **Usual amounts, then adjusted.** Every food starts from what people usually eat of it, so
  a wrong judgement of size cannot turn a naan into 22 g. No amount moves by more than four
  times.

Every evaluation goes through `foodsIn` (`packages/plate-analyzer`), the same function the
app calls, so a score is a score of what people get.

## Data flow at build time

1. `tools/fetch-assets.sh` — the USDA files, and the models needed to rebuild
   embeddings or train the camera. Nothing is fetched at runtime except from the
   app's own origin.
2. `tools/build-nutrition-db.mjs` — parses FNDDS CSVs (note: `food_nutrient.
   nutrient_id` actually stores legacy `nutrient_nbr`), maps the 238-entry
   curated vocabulary to FNDDS foods via a scored substring matcher with
   per-entry fallback queries, emits `nutrition-db.json` + `vocabulary.json` +
   a human-reviewable `mapping-report.txt`.
   Entries may declare a `mix` — a mass-weighted recipe over FNDDS rows — for
   dishes FNDDS only lists in a form nobody eats (caesar salad without
   dressing) or does not list at all (coconut chutney). Every value still
   traces to USDA data, and the mapping report prints the recipe.
   The same step folds in `tools/data/claude-overlay.json` (step 4) and then
   runs every validation gate over the result, so a bad correction fails the
   build. It reads the pristine `nutrition-db.base.json` it writes first, never
   its own corrected output — otherwise a re-run would confirm its own past
   corrections.
3. `tools/build-embeddings.mjs` — runs the MobileCLIP text tower in Node
   (onnxruntime-node + transformers.js tokenizer) over ~3–9 ensembled prompts
   per label; ships only the 249×512 float32 matrix (498 KiB).
4. `npm run verify:nutrition` → `npm run adjudicate:nutrition` — two Claude
   models recompute every shipped food from a standard recipe and cross-check
   it against USDA *without seeing the USDA number*, writing
   `tools/data/claude-overlay.json`. `npm run build:catalogue` →
   `npm run build:library` extends breadth the same way, shipping
   `nutrition-library.json` (1,744 dishes, 53 KiB gzipped). All of this happens at
   build time and the results are committed: the app itself never calls a
   model over the network. See `docs/claude-nutrition.md`.

## Performance decisions

- **All ONNX sessions live in one Web Worker** — the UI thread never runs
  inference; progress/results stream via postMessage (transferables for
  pixel buffers and masks).
- **The plain WASM runtime, no WebGPU**: the builds of ONNX Runtime that include
  WebGPU (asyncify, JSEP) are reported to crash Safari on iOS 26.2, while the
  plain build is stable
  ([onnxruntime#26827](https://github.com/microsoft/onnxruntime/issues/26827)),
  so the worker imports `onnxruntime-web/wasm` and `tools/postbuild.mjs` fails a
  build that names another one.
- **One retry on a single thread** when the runtime fails to start: some phones
  refuse the shared memory that threads need.
- **COOP/COEP headers** documented + set in dev/preview so wasm gets threads;
  graceful single-thread fallback otherwise.
- **Lazy loading**: the camera is fetched with the first photo, with progress;
  nothing about it slows opening the diary.
- **Caching**: a hand-written service worker precaches the app shell. The camera
  model and the barcode table are not routed through it: the inference worker and
  the page write them into Cache Storage themselves (`app/src/model-cache.js`),
  because browsers may stop a service worker in the middle of a large download.
  That cache has its own name, `MODEL_CACHE`, so an update of the app does not
  fetch the camera again. The build fails if the model changes and the name does
  not, because devices would keep the old file.
- **Updates**: a new version is saved in full or not used at all. If one file
  fails to download, the install fails, the running version and its files stay,
  and the next visit fetches only what is missing. The barcode table is saved
  outside the shell, so until a new one has arrived the previous one answers.
- **The page is saved as `/`, never `/index.html`**, which Cloudflare Pages answers
  with a redirect; a browser refuses to open a page from a saved redirect. Every
  version up to December 2026 did save it, so phones that have one open the app
  once and then show an error. A new version mends that saved page before it
  downloads anything: the phone gets back in on its next visit instead of having
  to show the error until the whole update has arrived.

## App structure

The PWA is plain ES modules, one per screen, with no framework:

| module | responsibility |
|---|---|
| `main.js` | shell, theme, service worker, model worker, photo pipeline, settings |
| `ui.js` | `el()` builder, view switching, bottom-sheet stack, toasts, event bus |
| `db.js` | IndexedDB: entries, days, foods, meals, exercise, measurements, products |
| `foods.js` | one lookup across USDA, custom foods, scanned products, saved meals |
| `logfood.js` | add-food flow: tabs, serving size × count, quick add, builders |
| `today.js` | the diary: streak, calories, macros, meals, habits, completion |
| `nutrition-view.js` | calories / macros / nutrients, day or week |
| `progress-view.js` | weight, calorie trend, measurements |
| `exercise-view.js` | MET-based exercise logging |
| `barcode-scan.js` | camera loop, native or own decoder, device cache → bundled table |
| `barcode-db.js` | opens the packed barcode table (built from Open Food Facts at release time) |
| `plate-ui.js` | the plate editor: dish rows, serving stepper, "what is this?" sheet |
| `servings.js` | weight → words ("3¾ idli"), free of DOM and of the database |

Screens never write storage directly through each other: mutations emit `diary`,
`day`, `foods` or `profile` on the shared bus, and whichever screens are mounted
re-render themselves. That is what keeps "log a food from a sheet" correct
without any screen knowing who logged it.

## Error handling & honesty

- Every stage degrades explicitly: a size that cannot be judged → the usual
  serving; not food → a warning and the search box; an unsure name → its runners-up beside
  it, one tap away. Nothing is called measured.
- The evaluation harness runs the same library code via `onnxruntime-node`, so
  reported accuracy is the accuracy of what actually ships.

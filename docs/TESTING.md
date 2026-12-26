# Testing Documentation

Each layer answers a different question, and all of them exercise the code that ships.

## 1. Unit tests — "is the math right?" (`npm test`)

About 350 vitest cases across every package and the app, in about ten seconds. The ones that
carry weight:

- **provenance**: every shipped per-100 g value traced back to the USDA files, or to the
  recorded overlay for a corrected food. Skips itself when `tools/data/` is absent.
- **exactness**: every food × every nutrient × 11 portion sizes against an independent
  calculation; no NaN, no negative, no infinity.
- **food-recognition**: how the heads read their files, the gate between them, and the
  amounts: kept when they add up, larger on a fuller plate, never beyond four times.
- **diary, CSV, units, goals**: serving maths, streaks, and a diary that survives a round
  trip through its file.
- **offline**: the service worker, saved models and the barcode table, without a browser.
- **no-network**: no shipped file names another origin.

## 2. Nutrition in the browser — "does the screen show what the engine computed?"

`npm run test:nutrition-ui` (`eval/nutrition-e2e.mjs`) drives the built app in
headless Chrome and reads the **rendered** numbers back out of the DOM, against
an oracle computed independently in Node: 76 comparisons over single foods at
three portion sizes, a stepped serving, plate totals for five items, and a day
of six diary entries with section totals and the remaining banner.

The oracle scales as `per100g * (grams / 100)`. Written `p * g / 100` it differs
by one ULP and flips `toFixed(2)` at a `…5` boundary — which is how a test that
should be exact starts disagreeing about iron by 0.01.

## 3. The camera — "does the number match what a person sees?"

Eight measurements, because no one of them is the whole truth:

| | question | truth |
|---|---|---|
| `eval/daily-photos.mjs` | photos people took of what they ate: calories and macros right? | estimates by eye, written down before any output was seen |
| `eval/everyday-photos.mjs` | the same, 335 photos of 22 people the camera never saw; enough of them to tell versions apart | estimates by eye, half of them sealed |
| `eval/world-photos.mjs` | 124 dishes from many cuisines: name, sides, helping | estimates by eye; the photos were set aside before training |
| `eval/sides-photos.mjs` | 116 Indian plates: is every chutney, sambar and palya listed, and the total right? | two looks by eye that knew nothing of each other |
| `eval/weighed-plates.mjs` | canteen plates: how right, and what do names and a scale add? | a scale |
| `npm run test:vision` | 85 plates from 13 cuisines: dish names and calories | bands read by a person |
| `tools/camera/heads.py` | thousands of photos kept out of training: right food? | the label of the photo |
| `npm run test:stability` | the same photo saved five ways: same answer? | itself |

All but `heads.py` run the app's own code through `eval/lib/pipeline.mjs`. A benchmark
once kept a private copy of the pipeline for an hour, went stale, and reported numbers for a
path the app had stopped taking.

`eval/daily-photos.mjs` has two halves. The first was looked at while the camera was being
built and its thresholds chosen. The second, `--sealed`, is only ever scored, never
looked at to change something; it is the number to believe. 22 of the people in it appear in no training photo at all.

Truth from a photo is stated with room: from one picture, a person cannot tell 150 g of rice from
180 either.

## 4. Tracker flows — "does the diary actually work?"

`npm run test:tracker` (`eval/tracker-e2e.mjs`): 53 checks over 13 flows —
goals, search with serving sizes, editing an entry, quick add, custom foods,
recipes, barcode, exercise, habits, completing a day, copying a meal to another
day, the dashboard, progress. Fresh Chrome profile each run. The barcode flow
resolves from the bundled table, and `page.setRequestInterception` aborts and
records every request that leaves localhost: the run fails unless that list is
empty.

## 5. Browser end-to-end — "does the shipped PWA work?"

`npm run test:smoke` (`eval/browser-smoke.mjs`):

1. serves the build (starts its own `vite preview`),
2. uploads a fixture photo through the real file input,
3. waits for the camera to download and read it, polling what is on screen,
4. asserts the top candidate, kcal > 0, ≥4 macro rows, ≥10 micro rows, the
   non-food banner hidden, the service worker registered, and that the photo
   was analysed at `ANALYSIS_SIDE`,
5. saves to the diary and asserts the diary renders the entry,
6. captures `eval/results/browser-smoke.png`.

`npm run test:offline` proves the offline claim. It installs the app, opens it a
second time, downloads the camera, then closes Chrome and opens it again with
every host name unresolvable. The app has to open, draw every screen, resolve a
barcode, analyse a photo and add what is tapped in it.

It serves the build the way Cloudflare Pages does, and takes a URL, because the
host is part of the result: `node eval/offline-test.mjs
https://nutrilens-e4o.pages.dev` after a deploy. The live app once opened on the
first visit and never again. Pages redirects `/index.html` to `/`, the service
worker had saved that redirect, and a browser will not open a page from one. No
local server redirected, so every local test passed.

Cutting the network by restarting Chrome is deliberate too. DevTools' offline
switch covers the page but not its service worker, which then quietly fetches
whatever was never saved.

`npm run test:offline-failures` breaks one thing at a time and checks that the
app still opens and still tells the truth: an update that loses a file, a first
visit that does, a new barcode table that has not arrived, a model that fails to
download once, a full disk, an Android phone without Google's barcode library,
a phone that an old version locked out.
`app/test/offline.test.js` checks the same rules without a browser, in
milliseconds. Use `--only <regex>` to run some of the scenarios.

The build itself is the first check: `tools/postbuild.mjs` fails when a file in
it would be missing offline, or when a model changed but the name it is saved
under did not.

Smoke and offline both read the figure off whichever card is on screen, and **not** with `??`.
The plate card's elements exist in the document even when it is hidden, so
`plate-kcal ?? kcal-value` answers "0" the moment one dish became the default —
which is exactly what happened. Smoke failed on it; the offline test did not,
because it only checked that a dish had been *named*, and reported "Beignets,
0 kcal" as a pass. It now fails a run that reports no energy.

The offline tests start their own server on a free port. The other browser layers
share port 5199 and **reuse whatever is already serving
it** rather than starting a second one, so run them one at a time. The catch is
that killing one of these scripts on Windows leaves its `vite preview` behind —
the child outlives the shell that spawned it. The next run then silently reuses
a server from another session, possibly weeks old. If a browser test behaves
strangely, check for stray node processes holding 5199 before suspecting the
app.

## 6. The diary file — "is the CSV really the diary?"

`npm run test:file` (`eval/diary-file-e2e.mjs`): a lost database rebuilt from the file, a
figure changed in a spreadsheet, a diary opened on another phone, two diaries added
together twice, replacing and undoing, and that nothing leaves the device.

`npm run test:mobile` runs the app as two phones, and `npm run test:parity` goes through
the MyFitnessPal table row by row.

## What is deliberately not tested

- Pixel-exact golden-image tests of ONNX outputs (fragile across ORT versions);
  the statistical eval catches real regressions instead.
- A real iPhone or Android phone. The browser suites emulate their screens, touch and
  slow processors in Chrome; Safari itself is not covered.

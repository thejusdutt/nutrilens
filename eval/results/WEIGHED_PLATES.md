# How close is a photo to the scale?

Written by `eval/weighed-plates.mjs --report` on Nutrition5k (Google Research, CC BY 4.0): canteen
plates photographed from above, every ingredient weighed, none of them in the training photos.
The figures are the average error divided by the average plate.

## All 150 plates

| | calories | protein | carbohydrate | fat |
|---|---|---|---|---|
| Photo alone | 23% | 45% | 48% | 47% |
| + the weight of the whole plate | 25% | 38% | 45% | 47% |

## What it takes to come closer

The 108 plates made only of foods the app has a record for:

| | calories | protein | carbohydrate | fat | vitamins and minerals¹ |
|---|---|---|---|---|---|
| Photo alone | 23% | 42% | 39% | 46% | 43% |
| + the weight of the whole plate | 20% | 35% | 28% | 41% | 30% |
| + the right names, no scale | 23% | 35% | 33% | 32% | 45% |
| + the right names and the weight of the plate | 16% | 23% | 18% | 30% | 18% |
| + every food weighed | 9% | 8% | 8% | 24% | – |

¹ The middle one of 13. They were not measured in the dataset; the truth is USDA's figure for
the foods that were weighed.

The last line is not zero because the same food is not the same everywhere: it compares USDA's figure for
"chicken breast" with the dataset's for the chicken that was served. No photo can do better than that line.

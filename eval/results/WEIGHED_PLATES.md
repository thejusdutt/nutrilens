# How close is a photo to the scale?

Written by `eval/weighed-plates.mjs --report` on Nutrition5k (Google Research, CC BY 4.0): canteen
plates photographed from above, every ingredient weighed, none of them in the training photos.
The figures are the average error divided by the average plate.

## All 150 plates

| | calories | protein | carbohydrate | fat |
|---|---|---|---|---|
| Photo alone | 32% | 52% | 45% | 51% |
| + the weight of the whole plate | 47% | 46% | 56% | 75% |

## What it takes to come closer

The 108 plates made only of foods the app has a record for:

| | calories | protein | carbohydrate | fat | vitamins and minerals¹ |
|---|---|---|---|---|---|
| Photo alone | 31% | 51% | 37% | 48% | 45% |
| + the weight of the whole plate | 33% | 46% | 35% | 58% | 43% |
| + the right names, no scale | 26% | 35% | 40% | 35% | 51% |
| + the right names and the weight of the plate | 17% | 24% | 18% | 33% | 18% |
| + every food weighed | 9% | 8% | 8% | 23% | – |

¹ The middle one of 13. They were not measured in the dataset; the truth is USDA's figure for
the foods that were weighed.

The last line is not zero because the same food is not the same everywhere: it compares USDA's figure for
"chicken breast" with the dataset's for the chicken that was served. No photo can do better than that line.

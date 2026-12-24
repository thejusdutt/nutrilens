# How close is a photo to the scale?

Written by `eval/weighed-plates.mjs --report`: 150 canteen plates from Nutrition5k
(Google Research, CC BY 4.0), photographed from above, every ingredient weighed.

| | average plate | average error | error / average plate |
|---|---|---|---|
| Weight | 209 g | 109 g | 52% |
| Calories | 254 kcal | 150 kcal | 59% |
| Protein | 17 g | 12 g | 70% |
| Carbohydrate | 19 g | 15 g | 78% |
| Fat | 13 g | 10 g | 78% |

Most of these plates hold several unrelated foods, and the app names one dish and
gives it that dish's typical serving. **A photo of a mixed plate is a rough guess**;
VISION_BENCH.md, scored against what a person would estimate from the same picture,
is kinder. For a number to rely on, weigh the food and enter the grams.

# How accurate are the estimated vitamins and minerals?

Written by `node tools/build-library-micros.mjs --score`.

The library's dishes get their micronutrients from an ingredient recipe. To see
how far off that is, 144 dishes that USDA publishes full figures for were mixed in,
and their recipes written from the name and macros alone, without sight of the
vitamins and minerals. This table compares the result with USDA.

| Nutrient | dishes | median error | median error, % of Daily Value per 400 kcal |
|---|---|---|---|
| Monounsaturated fat (g) | 143 | 15% | – |
| Polyunsaturated fat (g) | 143 | 20% | – |
| Cholesterol (mg) | 107 | 15% | 2.6 |
| Potassium (mg) | 144 | 10% | 0.8 |
| Calcium (mg) | 142 | 20% | 2.1 |
| Iron (mg) | 144 | 10% | 1.7 |
| Magnesium (mg) | 144 | 11% | 1.1 |
| Phosphorus (mg) | 144 | 12% | 2.3 |
| Zinc (mg) | 144 | 12% | 1.9 |
| Copper (mg) | 143 | 12% | 2.7 |
| Selenium (µg) | 141 | 7% | 3.1 |
| Vitamin A (µg) | 114 | 47% | 2.4 |
| Vitamin C (mg) | 103 | 65% | 2.7 |
| Vitamin D (µg) | 66 | 50% | 1.7 |
| Vitamin E (mg) | 133 | 26% | 2.1 |
| Vitamin K (µg) | 131 | 48% | 3.8 |
| Thiamin (B1) (mg) | 143 | 12% | 3.7 |
| Riboflavin (B2) (mg) | 144 | 14% | 2.9 |
| Niacin (B3) (mg) | 144 | 9% | 2.8 |
| Vitamin B6 (mg) | 143 | 19% | 2.8 |
| Folate (µg) | 140 | 15% | 3.7 |
| Vitamin B12 (µg) | 108 | 25% | 5.1 |
| Choline (mg) | 127 | 9% | 1.0 |

Read it as a best case. The controls are mostly American dishes with correct
macros; for a regional dish whose macros are themselves estimated, or that needed
a stand-in ingredient, expect worse. Real cooks also differ from any one recipe.

# Dishes from many cuisines

124 photos kept out of all training, near-duplicates included, scored by `node eval/world-photos.mjs`.

| Cuisine | Photos | Dish named right | kcal off by | protein | carbs | fat | kcal within 25% or 50 | all together | sides found |
|---|---|---|---|---|---|---|---|---|---|
| **All** | 124 | 76% | 19% | 25% | 26% | 31% | 91 | 0% | 25 of 38 |
| Indian | 34 | 97% | 17% | 24% | 19% | 31% | 26 | +11% | 10 of 11 |
| World | 72 | 67% | 20% | 23% | 31% | 31% | 51 | -5% | 13 of 24 |
| Malaysian | 10 | 60% | 22% | 39% | 29% | 29% | 7 | -10% | 2 of 2 |
| Vietnamese | 8 | 88% | 13% | 23% | 16% | 30% | 7 | +11% | 0 of 1 |

What these numbers are: the truth is one careful look per photo by Claude, not a scale, and the
portions the camera learned come from the same eye on other photos. They show that the dish, its
sides and its helping make sense. Against food that was weighed the camera is off by more: see
WEIGHED_PLATES.md.

On the same photos the camera of early December 2026 gave 73% named, 33% off, 48 near, -27% and
8 sides; the one of 25 December 77%, 20%, 89, -7% and 16. That one had a rule (beside.js) written after
reading a list of this test's sides. Since then nothing was chosen on it: the four looks at the corners
of a photo (around.js) replaced a search of twelve small pieces, and their thresholds come from 460 other dishes.

A dish that looks like another is still named as the other: rare breads, puddings and rice
cakes most of all. The app always offers the next guesses and a search.

# Dishes from many cuisines

124 photos kept out of all training, near-duplicates included, scored by `node eval/world-photos.mjs`.

| Cuisine | Photos | Dish named right | kcal off by | protein | carbs | fat | kcal within 25% or 50 | all together | sides found |
|---|---|---|---|---|---|---|---|---|---|
| **All** | 124 | 77% | 20% | 25% | 29% | 30% | 89 | -7% | 16 of 38 |
| Indian | 34 | 97% | 16% | 23% | 23% | 25% | 27 | -4% | 6 of 11 |
| World | 72 | 69% | 23% | 27% | 35% | 34% | 47 | -9% | 8 of 24 |
| Malaysian | 10 | 70% | 15% | 28% | 38% | 19% | 8 | -10% | 1 of 2 |
| Vietnamese | 8 | 75% | 13% | 16% | 11% | 28% | 7 | +7% | 1 of 1 |

What these numbers are: the truth is one careful look per photo by Claude, not a scale, and the
portions the camera learned come from the same eye on other photos. They show that the dish, its
sides and its helping make sense. Against food that was weighed the camera is off by more: see
WEIGHED_PLATES.md.

What came before, on the same photos: 73% named, kcal off by 33%, 48 within 25% or 50 kcal,
everything together 27% too low, 8 of 38 sides. The first run after training gave 80%, 22%, 84,
-5% and 17. The rule on what may be listed beside a dish (packages/plate-analyzer/src/beside.js)
was written after reading that run's lists, so the figures above are a little flattered by it.

A dish that looks like another is still named as the other: rare breads, puddings and rice
cakes most of all. The app always offers the next guesses and a search.

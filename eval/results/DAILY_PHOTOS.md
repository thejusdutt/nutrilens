# Photos of daily life

Written by `node eval/daily-photos.mjs --sealed`. Photos drawn at random from what people in a
nutrition study ate: how far are calories and macros from what a careful look says? The first
number is the 85 MB camera this one replaced, the second is the camera that ships.

| photos | n | calories off by | protein | carbohydrate | fat | within 25% or 50 kcal | all photos added up |
|---|---|---|---|---|---|---|---|
| Open half, looked at while the camera was made | 56 | 51% → **32%** | 64% → 35% | 54% → 43% | 70% → 41% | 21 → **33** | 6% → 1% |
| **Sealed half, nothing tuned on it** | 57 | 49% → **27%** | 56% → 40% | 59% → 35% | 71% → 40% | 26 → **40** | 14% → 0% |
| of which: people in no training photo | 23 | 41% → **26%** | 46% → 32% | 50% → 33% | 56% → 37% | 12 → **17** | -12% → -4% |

"Off by" is the mean distance divided by the mean truth, so a 400 kcal meal counts for more than
an apple. "All photos added up" is what is left when the misses above and below cancel out, as they
do over a day or a week.

**The truth here is an estimate too**: made by eye, by Claude, from the same single photo, before any
output was seen. It cannot see the oil in a pan. Against a scale, see WEIGHED_PLATES.md.

## The sealed photos one by one

| what a careful look says | kcal | what the camera says | kcal |
|---|---|---|---|
| toast with avocado, kiwi, coffee with milk | 380 | Cocoa with milk 140 g + Tea 240 g + Pesto 14 g + Wholemeal bread 35 g + Kiwi 65 g | 340 |
| spinach and carrot salad | 90 | Green salad 65 g + Carrot 100 g + Olive oil 11 g | 153 |
| milky coffee | 115 | Coffee with milk 230 g | 99 |
| ham and cheese sandwich | 380 | White bread 35 g + Ham and cheese sandwich 65 g + Hard cheese 20 g + Croque-monsieur 70 g | 524 |
| vegetable omelette | 340 | Tortilla española 190 g | 327 |
| asparagus, cured ham, scrambled eggs, bread | 380 | Cured ham 45 g + White bread 70 g + Butter 11 g | 356 |
| milk | 100 | Coffee with milk 140 g + Cocoa with milk 100 g | 151 |
| chicken noodle soup | 220 | Soup, chicken 340 g | 136 |
| long toasts with tomato spread, avocado, cheese | 620 | Avocado 120 g + Wholemeal bread 70 g + Green salad 50 g | 380 |
| three apricots | 60 | Apricots 130 g | 62 |
| salad leaves, raspberries, cheese, ham, two rusks | 270 | Cooked ham 40 g + Wholemeal bread 45 g + Hard cheese 25 g + Green salad 50 g + Cream cheese 19 g + Raspberries 60 g | 369 |
| grilled squid | 100 | White fish 280 g | 294 |
| filled puff pastry | 350 | Sausage Roll 120 g | 396 |
| bread with butter, orange, cocoa | 480 | Cocoa with milk 160 g + Wholemeal bread 35 g + Orange juice 160 g + Butter 7 g + Boiled egg 40 g | 424 |
| half a banana | 65 | Banana 100 g | 97 |
| banana | 105 | Banana 130 g | 126 |
| potato and tuna salad | 320 | Potato and tuna salad 190 g | 285 |
| tuna steak | 220 | Salmon 110 g | 227 |
| black coffee, ladyfinger | 45 | Biscuits 20 g + Coffee with milk 180 g | 176 |
| asparagus with egg, tomatoes | 240 | Green beans 280 g + Tomato 95 g + Cucumber 65 g | 144 |
| cocoa, four digestive biscuits | 430 | Biscuits 30 g + Coffee with milk 240 g | 251 |
| pear | 100 | Pear 210 g | 124 |
| green vegetable soup with cheese | 230 | Vegetable soup 690 g | 186 |
| coffee with skimmed milk | 45 | Cocoa with milk 85 g | 77 |
| rice with vegetables and meat | 480 | White rice 140 g + Green beans 110 g + Mixed vegetables 120 g + Tuna 110 g + Cooked carrots 100 g | 448 |
| cashews | 125 | Cashews 15 g | 86 |
| milky coffee | 90 | Cocoa with milk 140 g | 127 |
| milk | 125 | Coffee with milk 210 g | 90 |
| three croquettes, omelette, white asparagus | 560 | Fried fish 120 g + Chips 130 g | 636 |
| apple | 85 | Apple 220 g | 134 |
| orange juice | 90 | Orange juice 180 g | 85 |
| red cabbage salad with raisins and nuts, orange | 330 | Carrot salad 190 g | 210 |
| yogurt with berries | 140 | Yogurt 100 g + Muesli 25 g | 168 |
| hazelnuts | 115 | Hazelnuts 25 g | 157 |
| vermouth | 110 | Iced tea 65 g + Tea 240 g | 22 |
| lentil salad | 260 | Lentils 130 g + Beef 75 g | 389 |
| tomato and pepper with tuna | 230 | Tomato 240 g + Tuna 180 g | 196 |
| tuna salad, yogurt | 230 | Tuna 80 g + Water 250 g + Yogurt 240 g | 255 |
| four large prawns | 100 | Shrimp 140 g | 181 |
| kiwi | 45 | Kiwi 80 g | 49 |
| bread, 56 g on the scale in the photo | 145 | White bread 70 g | 187 |
| two peaches | 90 | Peach 140 g | 64 |
| toast with tomato, coffee with milk | 340 | Cocoa with milk 180 g + White bread 40 g + Olive oil 9 g + Tomato 80 g + Jam 16 g | 410 |
| yogurt, half an orange, water | 110 | Orange 150 g | 75 |
| large toast, tomato, oil | 380 | White bread 110 g + Olive oil 12 g | 402 |
| two toasts with oil | 280 | Wholemeal bread 70 g + Olive oil 10 g | 268 |
| last of a milky coffee | 40 | Coffee with milk 150 g | 65 |
| croissant with sliced ham | 330 | Cooked ham 150 g | 152 |
| toast with tomato and anchovies | 190 | Bacon 60 g | 290 |
| cherries, roast peppers and courgette | 230 | Black olives 35 g + Cherries 160 g | 154 |
| coffee with milk, nectarine, two apricots | 160 | Cocoa with milk 130 g + Mandarin 65 g + Apricots 65 g + Coffee 180 g | 186 |
| shredded chicken, tomato | 240 | Tomato 150 g + Tuna 65 g + Chicken breast 95 g | 235 |
| sugar-free tonic | 5 | Zero-sugar cola 330 g | 7 |
| two boiled eggs | 145 | Boiled egg 100 g | 155 |
| watermelon | 90 | Watermelon 310 g | 93 |
| cured ham | 120 | Cured ham 20 g + Bacon 13 g | 102 |
| banana | 105 | Banana 70 g | 68 |

# Photos of daily life

Written by `node eval/daily-photos.mjs --sealed`. Photos drawn at random from what people in a
nutrition study ate: how far are calories and macros from what a careful look says? The first
number is the 85 MB camera this one replaced, the second is the camera that ships.

| photos | n | calories off by | protein | carbohydrate | fat | within 25% or 50 kcal | all photos added up |
|---|---|---|---|---|---|---|---|
| Open half, looked at while the camera was made | 56 | 51% → **29%** | 64% → 36% | 54% → 43% | 70% → 40% | 21 → **30** | 6% → 2% |
| **Sealed half, nothing tuned on it** | 57 | 49% → **33%** | 56% → 41% | 59% → 40% | 71% → 52% | 26 → **32** | 14% → 7% |
| of which: people in no training photo | 23 | 41% → **30%** | 46% → 32% | 50% → 41% | 56% → 46% | 12 → **15** | -12% → -1% |

"Off by" is the mean distance divided by the mean truth, so a 400 kcal meal counts for more than
an apple. "All photos added up" is what is left when the misses above and below cancel out, as they
do over a day or a week.

**The truth here is an estimate too**: made by eye, by Claude, from the same single photo, before any
output was seen. It cannot see the oil in a pan. Against a scale, see WEIGHED_PLATES.md.

## The sealed photos one by one

| what a careful look says | kcal | what the camera says | kcal |
|---|---|---|---|
| toast with avocado, kiwi, coffee with milk | 380 | Cocoa with milk 210 g + Tea 240 g + Wholemeal bread 40 g + Kiwi 70 g | 338 |
| spinach and carrot salad | 90 | Green salad 65 g + Carrot 160 g + Tomato 160 g | 107 |
| milky coffee | 115 | Coffee with milk 110 g + Cocoa with milk 85 g | 125 |
| ham and cheese sandwich | 380 | Ham and cheese sandwich 65 g + Croque-monsieur 65 g + Hard cheese 19 g + White bread 30 g + Cooked ham 30 g | 524 |
| vegetable omelette | 340 | Tortilla española 210 g + Tomato 100 g | 379 |
| asparagus, cured ham, scrambled eggs, bread | 380 | White bread 55 g + Cured ham 60 g | 264 |
| milk | 100 | Coffee with milk 140 g + Cocoa with milk 100 g | 151 |
| chicken noodle soup | 220 | Soup, chicken 340 g | 136 |
| long toasts with tomato spread, avocado, cheese | 620 | Avocado 80 g + White bread 60 g + Tomato 85 g + Cream cheese 20 g | 374 |
| three apricots | 60 | Apricots 120 g | 58 |
| salad leaves, raspberries, cheese, ham, two rusks | 270 | Cooked ham 40 g + Wholemeal bread 40 g + Cream cheese 17 g + Green salad 50 g + Hard cheese 25 g + Raspberries 60 g | 349 |
| grilled squid | 100 | White fish 210 g | 221 |
| filled puff pastry | 350 | Breakfast burrito 190 g | 460 |
| bread with butter, orange, cocoa | 480 | Boiled egg 45 g + Cocoa with milk 190 g + Wholemeal bread 40 g | 344 |
| half a banana | 65 | Banana 120 g | 116 |
| banana | 105 | Banana 130 g | 126 |
| potato and tuna salad | 320 | Potato and tuna salad 200 g | 300 |
| tuna steak | 220 | Salmon 130 g | 268 |
| black coffee, ladyfinger | 45 | Biscuits 16 g + Cocoa with milk 120 g | 188 |
| asparagus with egg, tomatoes | 240 | Green beans 290 g + Tomato 95 g + Asparagus 130 g + Cucumber 65 g | 176 |
| cocoa, four digestive biscuits | 430 | Coffee with milk 240 g + Biscuits 30 g | 251 |
| pear | 100 | Pear 230 g | 136 |
| green vegetable soup with cheese | 230 | Vegetable soup 550 g | 149 |
| coffee with skimmed milk | 45 | Masala Chai 200 g | 96 |
| rice with vegetables and meat | 480 | Green beans 110 g + White rice 130 g + Tuna 95 g + Mixed vegetables 120 g + Cooked carrots 95 g | 420 |
| cashews | 125 | Cashews 14 g | 80 |
| milky coffee | 90 | Coffee with milk 280 g | 120 |
| milk | 125 | Coffee with milk 110 g + Cocoa with milk 80 g | 120 |
| three croquettes, omelette, white asparagus | 560 | Fried fish 160 g + Chips 160 g + Mayonnaise 15 g | 912 |
| apple | 85 | Apple 190 g | 116 |
| orange juice | 90 | Orange juice 230 g | 108 |
| red cabbage salad with raisins and nuts, orange | 330 | Mandarin 80 g + Pear 150 g + Ratatouille 140 g + Beetroot 75 g + Bacon 15 g + Fried fish 80 g | 505 |
| yogurt with berries | 140 | Yogurt 190 g | 148 |
| hazelnuts | 115 | Hazelnuts 45 g | 283 |
| vermouth | 110 | Iced tea 65 g | 20 |
| lentil salad | 260 | Lentils 190 g + White rice 120 g | 470 |
| tomato and pepper with tuna | 230 | Tomato 290 g + Tuna 180 g | 205 |
| tuna salad, yogurt | 230 | Tuna 160 g + Water 250 g + Tomato 85 g + Peas 110 g | 244 |
| four large prawns | 100 | Shrimp 120 g | 155 |
| kiwi | 45 | Kiwi 75 g | 48 |
| bread, 56 g on the scale in the photo | 145 | White bread 90 g | 240 |
| two peaches | 90 | Peach 150 g | 69 |
| toast with tomato, coffee with milk | 340 | Cocoa with milk 150 g + Tomato 75 g + White bread 35 g + Olive oil 8 g + Jam 15 g | 357 |
| yogurt, half an orange, water | 110 | Orange 110 g + Yogurt 60 g | 102 |
| large toast, tomato, oil | 380 | Toast 110 g | 322 |
| two toasts with oil | 280 | Wholemeal bread 70 g + Olive oil 9 g | 259 |
| last of a milky coffee | 40 | Coffee with milk 160 g | 69 |
| croissant with sliced ham | 330 | Croissant 55 g + Cooked ham 45 g | 269 |
| toast with tomato and anchovies | 190 | Tomato 120 g + Bacon 30 g + Olive oil 10 g | 257 |
| cherries, roast peppers and courgette | 230 | Cherries 190 g + Black olives 35 g + Bell pepper 55 g | 190 |
| coffee with milk, nectarine, two apricots | 160 | Cocoa with milk 110 g + Mandarin 65 g + Apricots 60 g + Coffee with milk 130 g + Orange 95 g + Coffee 180 g | 269 |
| shredded chicken, tomato | 240 | Tomato 190 g + Tuna 75 g + Chicken breast 140 g | 323 |
| sugar-free tonic | 5 | Zero-sugar cola 330 g | 7 |
| two boiled eggs | 145 | Boiled egg 65 g | 101 |
| watermelon | 90 | Watermelon 280 g | 84 |
| cured ham | 120 | Cured ham 40 g | 78 |
| banana | 105 | Banana 85 g | 82 |

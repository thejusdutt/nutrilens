# Photos of daily life

Written by `node eval/daily-photos.mjs --sealed`. Photos drawn at random from what people in a
nutrition study ate: how far are calories and macros from what a careful look says? The first
number is the 85 MB camera this one replaced, the second is the camera that ships.

| photos | n | calories off by | protein | carbohydrate | fat | within 25% or 50 kcal | all photos added up |
|---|---|---|---|---|---|---|---|
| Open half, looked at while the camera was made | 56 | 51% → **30%** | 64% → 35% | 54% → 44% | 70% → 42% | 21 → **32** | 6% → 3% |
| **Sealed half, nothing tuned on it** | 57 | 49% → **31%** | 56% → 39% | 59% → 45% | 71% → 51% | 26 → **34** | 14% → 7% |
| of which: people in no training photo | 23 | 41% → **30%** | 46% → 33% | 50% → 47% | 56% → 46% | 12 → **14** | -12% → -1% |

"Off by" is the mean distance divided by the mean truth, so a 400 kcal meal counts for more than
an apple. "All photos added up" is what is left when the misses above and below cancel out, as they
do over a day or a week.

**The truth here is an estimate too**: made by eye, by Claude, from the same single photo, before any
output was seen. It cannot see the oil in a pan. Against a scale, see WEIGHED_PLATES.md.

## The sealed photos one by one

| what a careful look says | kcal | what the camera says | kcal |
|---|---|---|---|
| toast with avocado, kiwi, coffee with milk | 380 | Cocoa with milk 180 g + Tea 240 g + Kiwi 65 g + Wholemeal bread 40 g | 307 |
| spinach and carrot salad | 90 | Green salad 65 g + Carrot 210 g + Tomato 150 g | 126 |
| milky coffee | 115 | Coffee with milk 110 g + Cocoa with milk 85 g | 125 |
| ham and cheese sandwich | 380 | Ham and cheese sandwich 75 g + Croque-monsieur 75 g + Hard cheese 20 g + White bread 35 g | 562 |
| vegetable omelette | 340 | Tortilla española 220 g + Tomato 80 g | 358 |
| asparagus, cured ham, scrambled eggs, bread | 380 | White bread 60 g + Cured ham 60 g | 277 |
| milk | 100 | Coffee with milk 140 g + Cocoa with milk 100 g | 151 |
| chicken noodle soup | 220 | Soup, chicken 360 g | 144 |
| long toasts with tomato spread, avocado, cheese | 620 | Avocado 65 g + Wholemeal bread 55 g + Tomato 80 g + Cream cheese 20 g | 328 |
| three apricots | 60 | Apricots 130 g | 62 |
| salad leaves, raspberries, cheese, ham, two rusks | 270 | Cooked ham 40 g + Wholemeal bread 45 g + Cream cheese 17 g + Hard cheese 25 g + Raspberries 60 g + Green salad 50 g | 362 |
| grilled squid | 100 | White fish 210 g | 221 |
| filled puff pastry | 350 | Breakfast burrito 190 g | 460 |
| bread with butter, orange, cocoa | 480 | Cocoa with milk 210 g + Boiled egg 50 g + Wholemeal bread 40 g | 370 |
| half a banana | 65 | Banana 120 g | 116 |
| banana | 105 | Banana 120 g | 116 |
| potato and tuna salad | 320 | Potato and tuna salad 200 g | 300 |
| tuna steak | 220 | Salmon 110 g | 227 |
| black coffee, ladyfinger | 45 | Biscuits 16 g + Cocoa with milk 110 g | 179 |
| asparagus with egg, tomatoes | 240 | Green beans 280 g + Tomato 100 g + Asparagus 140 g + Cucumber 65 g | 175 |
| cocoa, four digestive biscuits | 430 | Biscuits 30 g + Coffee with milk 250 g | 255 |
| pear | 100 | Pear 260 g | 153 |
| green vegetable soup with cheese | 230 | Vegetable soup 680 g | 184 |
| coffee with skimmed milk | 45 | Masala Chai 210 g | 101 |
| rice with vegetables and meat | 480 | Green beans 110 g + White rice 140 g + Tuna 100 g + Mixed vegetables 120 g + Cooked carrots 100 g | 440 |
| cashews | 125 | Cashews 16 g | 92 |
| milky coffee | 90 | Coffee with milk 270 g | 116 |
| milk | 125 | Coffee with milk 120 g + Cocoa with milk 85 g | 129 |
| three croquettes, omelette, white asparagus | 560 | Fried fish 140 g + Chips 150 g + Mayonnaise 15 g | 839 |
| apple | 85 | Apple 190 g | 116 |
| orange juice | 90 | Orange juice 210 g | 99 |
| red cabbage salad with raisins and nuts, orange | 330 | Mandarin 85 g + Pear 170 g + Ratatouille 160 g + Beetroot 80 g + Bacon 17 g + Shrimp 75 g | 468 |
| yogurt with berries | 140 | Yogurt 180 g | 140 |
| hazelnuts | 115 | Hazelnuts 45 g | 283 |
| vermouth | 110 | Iced tea 65 g | 20 |
| lentil salad | 260 | Lentils 170 g + White rice 150 g | 394 |
| tomato and pepper with tuna | 230 | Tomato 270 g + Tuna 160 g | 185 |
| tuna salad, yogurt | 230 | Tuna 210 g + Water 250 g + Tomato 160 g | 207 |
| four large prawns | 100 | Shrimp 140 g | 181 |
| kiwi | 45 | Kiwi 75 g | 48 |
| bread, 56 g on the scale in the photo | 145 | White bread 90 g | 240 |
| two peaches | 90 | Peach 150 g | 69 |
| toast with tomato, coffee with milk | 340 | Cocoa with milk 180 g + Tomato 80 g + Olive oil 9 g + Jam 16 g + White bread 40 g | 410 |
| yogurt, half an orange, water | 110 | Orange 110 g + Yogurt 65 g | 106 |
| large toast, tomato, oil | 380 | Toast 120 g | 352 |
| two toasts with oil | 280 | Wholemeal bread 75 g + Olive oil 8 g | 263 |
| last of a milky coffee | 40 | Coffee with milk 170 g | 73 |
| croissant with sliced ham | 330 | Croissant 65 g + Cooked ham 45 g | 309 |
| toast with tomato and anchovies | 190 | Bacon 30 g + Tomato 120 g + Olive oil 10 g | 257 |
| cherries, roast peppers and courgette | 230 | Cherries 150 g + Black olives 35 g + Tomato 90 g + Bell pepper 55 g | 178 |
| coffee with milk, nectarine, two apricots | 160 | Cocoa with milk 120 g + Mandarin 65 g + Apricots 65 g + Coffee with milk 150 g + Coffee 180 g + Apple 95 g | 299 |
| shredded chicken, tomato | 240 | Tomato 170 g + Tuna 70 g + Chicken breast 110 g | 267 |
| sugar-free tonic | 5 | Zero-sugar cola 330 g | 7 |
| two boiled eggs | 145 | Boiled egg 70 g | 109 |
| watermelon | 90 | Watermelon 280 g | 84 |
| cured ham | 120 | Cured ham 50 g | 98 |
| banana | 105 | Banana 85 g | 82 |

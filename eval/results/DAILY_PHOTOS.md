# Photos of daily life

Written by `node eval/daily-photos.mjs --sealed`. Photos drawn at random from what people in a
nutrition study ate: how far are calories and macros from what a careful look says? The first
number is the 85 MB camera this one replaced, the second is the camera that ships.

| photos | n | calories off by | protein | carbohydrate | fat | within 25% or 50 kcal | all photos added up |
|---|---|---|---|---|---|---|---|
| Open half, looked at while the camera was made | 56 | 51% → **31%** | 64% → 35% | 54% → 40% | 70% → 40% | 21 → **30** | 6% → -3% |
| **Sealed half, scored once at the end** | 57 | 49% → **27%** | 56% → 39% | 59% → 37% | 71% → 38% | 26 → **39** | 14% → -4% |
| of which: people in no training photo | 23 | 41% → **29%** | 46% → 33% | 50% → 33% | 56% → 39% | 12 → **15** | -12% → -8% |

"Off by" is the mean distance divided by the mean truth, so a 400 kcal meal counts for more than
an apple. "All photos added up" is what is left when the misses above and below cancel out, as they
do over a day or a week.

**The truth here is an estimate too**: made by eye, by Claude, from the same single photo, before any
output was seen. It cannot see the oil in a pan. Against a scale, see WEIGHED_PLATES.md.

## The sealed photos one by one

| what a careful look says | kcal | what the camera says | kcal |
|---|---|---|---|
| toast with avocado, kiwi, coffee with milk | 380 | Cocoa with milk 140 g + Tea 240 g + Wholemeal bread 35 g + Pesto 14 g + Kiwi 65 g | 340 |
| spinach and carrot salad | 90 | Green salad 60 g + Carrot 75 g + Olive oil 12 g | 151 |
| milky coffee | 115 | Coffee with milk 240 g | 103 |
| ham and cheese sandwich | 380 | White bread 30 g + Ham and cheese sandwich 60 g + Hard cheese 19 g | 309 |
| vegetable omelette | 340 | Tortilla española 190 g | 327 |
| asparagus, cured ham, scrambled eggs, bread | 380 | Cured ham 35 g + White bread 45 g + Asparagus 110 g + Butter 9 g | 278 |
| milk | 100 | Coffee with milk 150 g + Cocoa with milk 120 g | 174 |
| chicken noodle soup | 220 | Soup, chicken 330 g | 132 |
| long toasts with tomato spread, avocado, cheese | 620 | Avocado 80 g + White bread 50 g + Green salad 50 g + Cream cheese 20 g | 342 |
| three apricots | 60 | Apricots 120 g | 58 |
| salad leaves, raspberries, cheese, ham, two rusks | 270 | Cheese plate 95 g | 362 |
| grilled squid | 100 | White fish 270 g | 284 |
| filled puff pastry | 350 | Sausage Roll 85 g | 281 |
| bread with butter, orange, cocoa | 480 | Cocoa with milk 160 g + Wholemeal bread 35 g + Boiled egg 40 g + Orange juice 160 g + Butter 7 g + Orange 120 g | 484 |
| half a banana | 65 | Banana 110 g | 107 |
| banana | 105 | Banana 130 g | 126 |
| potato and tuna salad | 320 | Potato and tuna salad 200 g | 300 |
| tuna steak | 220 | Salmon 130 g | 268 |
| black coffee, ladyfinger | 45 | Biscuits 20 g + Coffee with milk 180 g | 176 |
| asparagus with egg, tomatoes | 240 | Green beans 120 g + Tomato 85 g + Cucumber 60 g + Asparagus 110 g + Bacon 30 g | 243 |
| cocoa, four digestive biscuits | 430 | Biscuits 25 g + Coffee with milk 230 g | 222 |
| pear | 100 | Pear 200 g | 118 |
| green vegetable soup with cheese | 230 | Cream Of Broccoli Soup 230 g | 184 |
| coffee with skimmed milk | 45 | Cocoa with milk 90 g | 82 |
| rice with vegetables and meat | 480 | Mixed rice plate (nasi campur) 360 g | 516 |
| cashews | 125 | Cashews 10 g | 57 |
| milky coffee | 90 | Coffee with milk 250 g | 108 |
| milk | 125 | Coffee with milk 210 g | 90 |
| three croquettes, omelette, white asparagus | 560 | Fried fish 120 g + Chips 110 g | 578 |
| apple | 85 | Apple 200 g | 122 |
| orange juice | 90 | Orange juice 200 g | 94 |
| red cabbage salad with raisins and nuts, orange | 330 | Carrot salad 200 g | 221 |
| yogurt with berries | 140 | Raita 80 g | 52 |
| hazelnuts | 115 | Hazelnuts 25 g | 157 |
| vermouth | 110 | Iced tea 65 g + Cola 85 g + Tea 240 g | 58 |
| lentil salad | 260 | Lentils 120 g + Beef 80 g | 384 |
| tomato and pepper with tuna | 230 | Tomato 220 g + Tuna 170 g | 184 |
| tuna salad, yogurt | 230 | Tuna 85 g + Water 250 g + Yogurt 160 g + Mixed salad 130 g | 228 |
| four large prawns | 100 | Shrimp 100 g | 129 |
| kiwi | 45 | Kiwi 95 g | 58 |
| bread, 56 g on the scale in the photo | 145 | White bread 75 g | 200 |
| two peaches | 90 | Peach 170 g | 78 |
| toast with tomato, coffee with milk | 340 | Cocoa with milk 160 g + White bread 35 g + Coffee 180 g + Tomato 80 g + Olive oil 8 g + Jam 15 g | 369 |
| yogurt, half an orange, water | 110 | Orange 180 g | 90 |
| large toast, tomato, oil | 380 | White bread 80 g + Olive oil 9 g + Tomato 85 g | 310 |
| two toasts with oil | 280 | Wholemeal bread 85 g + Olive oil 9 g | 297 |
| last of a milky coffee | 40 | Coffee with milk 140 g | 60 |
| croissant with sliced ham | 330 | Cooked ham 160 g | 162 |
| toast with tomato and anchovies | 190 | Bacon 60 g | 290 |
| cherries, roast peppers and courgette | 230 | Black olives 35 g + Cherries 120 g + Tomato 90 g | 142 |
| coffee with milk, nectarine, two apricots | 160 | Cocoa with milk 140 g + Mandarin 70 g + Coffee 180 g + Apricots 65 g | 198 |
| shredded chicken, tomato | 240 | Tomato 140 g + Tuna 70 g + Chicken breast 120 g | 278 |
| sugar-free tonic | 5 | Cola 110 g | 46 |
| two boiled eggs | 145 | Boiled egg 65 g | 101 |
| watermelon | 90 | Watermelon 260 g | 78 |
| cured ham | 120 | Cured ham 50 g | 98 |
| banana | 105 | Banana 60 g | 58 |

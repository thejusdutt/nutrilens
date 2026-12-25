# Photos of daily life

Written by `node eval/daily-photos.mjs --sealed`. Photos drawn at random from what people in a
nutrition study ate: how far are calories and macros from what a careful look says? The first
number is the 85 MB camera this one replaced, the second is the camera that ships.

| photos | n | calories off by | protein | carbohydrate | fat | within 25% or 50 kcal | all photos added up |
|---|---|---|---|---|---|---|---|
| Open half, looked at while the camera was made | 56 | 51% → **29%** | 64% → 37% | 54% → 40% | 70% → 42% | 21 → **32** | 6% → 4% |
| **Sealed half, nothing tuned on it** | 57 | 49% → **33%** | 56% → 45% | 59% → 45% | 71% → 50% | 26 → **34** | 14% → 13% |
| of which: people in no training photo | 23 | 41% → **30%** | 46% → 36% | 50% → 47% | 56% → 44% | 12 → **14** | -12% → 7% |

"Off by" is the mean distance divided by the mean truth, so a 400 kcal meal counts for more than
an apple. "All photos added up" is what is left when the misses above and below cancel out, as they
do over a day or a week.

**The truth here is an estimate too**: made by eye, by Claude, from the same single photo, before any
output was seen. It cannot see the oil in a pan. Against a scale, see WEIGHED_PLATES.md.

## The sealed photos one by one

| what a careful look says | kcal | what the camera says | kcal |
|---|---|---|---|
| toast with avocado, kiwi, coffee with milk | 380 | Cocoa with milk 220 g + Tea 240 g + Kiwi 65 g + Wholemeal bread 40 g | 344 |
| spinach and carrot salad | 90 | Green salad 70 g + Carrot 180 g + Tomato 320 g | 145 |
| milky coffee | 115 | Coffee with milk 110 g + Cocoa with milk 75 g | 116 |
| ham and cheese sandwich | 380 | Ham and cheese sandwich 60 g + Croque-monsieur 60 g + Hard cheese 18 g + White bread 30 g | 464 |
| vegetable omelette | 340 | Tortilla española 260 g + Tomato 75 g | 419 |
| asparagus, cured ham, scrambled eggs, bread | 380 | White bread 50 g + Cured ham 75 g | 280 |
| milk | 100 | Coffee with milk 130 g + Cocoa with milk 80 g | 129 |
| chicken noodle soup | 220 | Soup, chicken 330 g | 132 |
| long toasts with tomato spread, avocado, cheese | 620 | Avocado 90 g + Wholemeal bread 75 g + Tomato 85 g + Cream cheese 25 g | 437 |
| three apricots | 60 | Apricots 140 g | 67 |
| salad leaves, raspberries, cheese, ham, two rusks | 270 | Cooked ham 40 g + Wholemeal bread 55 g + Cream cheese 17 g + Hard cheese 25 g + Raspberries 65 g + Green salad 50 g | 390 |
| grilled squid | 100 | White fish 190 g | 200 |
| filled puff pastry | 350 | Breakfast burrito 190 g | 460 |
| bread with butter, orange, cocoa | 480 | Cocoa with milk 240 g + Boiled egg 45 g + Wholemeal bread 40 g | 390 |
| half a banana | 65 | Banana 120 g | 116 |
| banana | 105 | Banana 120 g | 116 |
| potato and tuna salad | 320 | Potato and tuna salad 220 g | 330 |
| tuna steak | 220 | Salmon 140 g | 288 |
| black coffee, ladyfinger | 45 | Biscuits 18 g + Cocoa with milk 120 g | 198 |
| asparagus with egg, tomatoes | 240 | Green beans 350 g + Tomato 100 g + Asparagus 120 g + Cucumber 65 g | 200 |
| cocoa, four digestive biscuits | 430 | Biscuits 30 g + Coffee with milk 240 g | 251 |
| pear | 100 | Pear 270 g | 159 |
| green vegetable soup with cheese | 230 | Vegetable soup 650 g | 176 |
| coffee with skimmed milk | 45 | Masala Chai 190 g | 91 |
| rice with vegetables and meat | 480 | Green beans 110 g + White rice 120 g + Tuna 120 g + Mixed vegetables 110 g + Cooked carrots 100 g | 425 |
| cashews | 125 | Cashews 12 g | 69 |
| milky coffee | 90 | Coffee with milk 270 g | 116 |
| milk | 125 | Coffee with milk 130 g + Cocoa with milk 75 g | 124 |
| three croquettes, omelette, white asparagus | 560 | Fried fish 160 g + Chips 150 g + Mayonnaise 14 g | 876 |
| apple | 85 | Apple 200 g | 122 |
| orange juice | 90 | Orange juice 240 g | 113 |
| red cabbage salad with raisins and nuts, orange | 330 | Mandarin 90 g + Pear 190 g + Ratatouille 170 g + Beetroot 80 g + Bacon 17 g + Shrimp 70 g | 482 |
| yogurt with berries | 140 | Yogurt 210 g | 164 |
| hazelnuts | 115 | Hazelnuts 40 g | 251 |
| vermouth | 110 | Iced tea 65 g | 20 |
| lentil salad | 260 | Lentils 260 g + White rice 150 g | 500 |
| tomato and pepper with tuna | 230 | Tomato 320 g + Tuna 190 g | 219 |
| tuna salad, yogurt | 230 | Tuna 250 g + Water 250 g + Tomato 290 g | 265 |
| four large prawns | 100 | Shrimp 150 g | 194 |
| kiwi | 45 | Kiwi 85 g | 54 |
| bread, 56 g on the scale in the photo | 145 | White bread 100 g | 267 |
| two peaches | 90 | Peach 200 g | 92 |
| toast with tomato, coffee with milk | 340 | Cocoa with milk 180 g + Tomato 80 g + Olive oil 10 g + Jam 15 g + White bread 40 g | 417 |
| yogurt, half an orange, water | 110 | Orange 95 g + Yogurt 45 g | 83 |
| large toast, tomato, oil | 380 | Toast 110 g | 322 |
| two toasts with oil | 280 | Wholemeal bread 90 g + Olive oil 8 g | 301 |
| last of a milky coffee | 40 | Coffee with milk 130 g | 56 |
| croissant with sliced ham | 330 | Croissant 70 g + Cooked ham 55 g | 340 |
| toast with tomato and anchovies | 190 | Bacon 40 g + Tomato 140 g + Olive oil 10 g | 309 |
| cherries, roast peppers and courgette | 230 | Cherries 170 g + Black olives 50 g + Tomato 110 g + Bell pepper 55 g | 213 |
| coffee with milk, nectarine, two apricots | 160 | Cocoa with milk 100 g + Mandarin 60 g + Apricots 60 g + Coffee with milk 140 g + Coffee 180 g + Apple 85 g | 265 |
| shredded chicken, tomato | 240 | Tomato 310 g + Tuna 75 g + Chicken breast 170 g | 393 |
| sugar-free tonic | 5 | Zero-sugar cola 330 g | 7 |
| two boiled eggs | 145 | Boiled egg 75 g | 116 |
| watermelon | 90 | Watermelon 280 g | 84 |
| cured ham | 120 | Cured ham 45 g | 88 |
| banana | 105 | Banana 90 g | 87 |

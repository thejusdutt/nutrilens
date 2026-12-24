# Can the camera name the dish?

Written by `tools/dish-head/train.py`. Top-1 / top-5 accuracy on 9,017 photos kept
out of training and tuning, near-copies included. "Before" is the same app without the dish head.

| Photos | n | before | now |
|---|---|---|---|
| **All** | 9,017 | 32.4% / 37.5% | **77.6%** / 93.8% |
| World dishes (Food500Cap) | 4,858 | 14.0% / 18.0% | **70.7%** / 92.1% |
| Vietnamese | 750 | 8.8% / 13.2% | **80.7%** / 95.1% |
| Indian | 550 | 45.3% / 52.7% | **85.6%** / 96.4% |
| Malaysian | 275 | 34.5% / 46.9% | **75.3%** / 91.6% |
| Food-101 | 1,649 | 92.2% / 98.7% | **86.4%** / 96.3% |
| Fruit, vegetables, everyday foods | 935 | 32.8% / 38.6% | **91.3%** / 96.7% |
| Only foods the old camera knew | 3,544 | 82.3% / 95.4% | **84.1%** / 95.1% |
| Known foods, hidden from training | 3,541 | 82.4% / 95.5% | **72.6%** / 93.7% |

Trained on 29,842 photos of 559 foods; settings chosen on 3,505 others. A dish
outside the camera's vocabulary counts as wrong, which is most of why "before" is
low. Calibration error (ECE) 0.010.

The last row answers what happens to foods the camera knew but that have no
training photos: known foods were hidden from the head, a quarter at a time.

These photos come from the same collections as the training photos, mostly one dish
to a picture. Expect less from a phone photo of a mixed plate; see VISION_BENCH.md
and WEIGHED_PLATES.md.

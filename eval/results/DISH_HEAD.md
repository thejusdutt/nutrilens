# Can the camera name the dish?

Written by `tools/dish-head/train.py`. Top-1 / top-5 accuracy on 9,017 photos kept
out of training and tuning, near-copies included. "Before" is the app without the dish head, when it also
carried a 93 MB Food-101 classifier; that is gone now.

| Photos | n | before | now |
|---|---|---|---|
| **All** | 9,017 | 32.4% / 37.5% | **78.1%** / 93.9% |
| World dishes (Food500Cap) | 4,858 | 14.0% / 18.0% | **68.4%** / 91.3% |
| Vietnamese | 750 | 8.8% / 13.2% | **85.6%** / 97.1% |
| Indian | 550 | 45.3% / 52.7% | **91.6%** / 97.8% |
| Malaysian | 275 | 34.5% / 46.9% | **81.5%** / 93.8% |
| Food-101 | 1,649 | 92.2% / 98.7% | **90.5%** / 97.4% |
| Fruit, vegetables, everyday foods | 935 | 32.8% / 38.6% | **90.9%** / 96.9% |
| Only foods the old camera knew | 3,544 | 82.3% / 95.4% | **86.3%** / 95.6% |
| Known foods, hidden from training | 3,541 | 82.4% / 95.5% | **68.0%** / 91.9% |

Trained on 68,648 photos of 559 foods; settings chosen on 3,505 others. A dish
outside the camera's vocabulary counts as wrong, which is most of why "before" is
low. Calibration error (ECE) 0.007.

The last row answers what happens to foods the camera knew but that have no
training photos: known foods were hidden from the head, a quarter at a time.

These photos come from the same collections as the training photos, mostly one dish
to a picture. Expect less from a phone photo of a mixed plate; see VISION_BENCH.md
and WEIGHED_PLATES.md.

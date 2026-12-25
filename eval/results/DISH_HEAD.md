# Can the camera name the dish?

Written by `tools/camera/heads.py`. Top-1 / top-5 accuracy on 9,017 photos kept
out of training and tuning, near-copies included. "Before" is the same head on the 72 MB
model this 13 MB one replaced.

| Photos | n | before | now |
|---|---|---|---|
| **All** | 9,017 | 78.1% / 93.9% | **72.7%** / 91.2% |
| World dishes (Food500Cap) | 4,858 | 68.4% / 91.3% | **61.6%** / 87.0% |
| Vietnamese | 750 | 85.6% / 97.1% | **83.3%** / 96.3% |
| Indian | 550 | 91.6% / 97.8% | **88.0%** / 96.5% |
| Malaysian | 275 | 81.5% / 93.8% | **79.3%** / 92.4% |
| Food-101 | 1,649 | 90.5% / 97.4% | **85.1%** / 96.4% |
| Fruit, vegetables, everyday foods | 935 | 90.9% / 96.9% | **89.2%** / 95.8% |
| Only foods the old camera knew | 3,544 | 86.3% / 95.6% | **81.0%** / 94.4% |
| Known foods, hidden from training | 3,541 | 68.0% / 91.9% | **62.6%** / 90.5% |

Trained on 135,674 views of 68,831 photos of 559 foods; settings chosen on 3,505 others.
Calibration error (ECE) 0.012.

The last row answers what happens to foods the camera knew but that have no
training photos: known foods were hidden from the head, a quarter at a time.

These photos come from the same collections as the training photos, mostly one dish
to a picture. Expect less from a phone photo of a mixed plate; see VISION_BENCH.md
and WEIGHED_PLATES.md.

"""Train the head that names whole dishes, and measure it on photos it never saw.

Input: the features of features.py. A photo's label becomes a food the app has
through tools/data/dish-classes.json. Three-way split: train; validation, which
picks the mixing weight and temperature; test, which only the report sees.

Usage: python train.py <workdir>
Writes app/public/data/dishes.{json,bin} and eval/results/DISH_HEAD.md
"""
import glob, json, os, sys
import numpy as np

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
DATA = os.path.join(ROOT, 'app/public/data')
SCALE, FLOOR = 10, -12


def log_softmax(x):
    x = x - x.max(1, keepdims=True)
    return x - np.log(np.exp(x).sum(1, keepdims=True))


def load(workdir):
    classes = json.load(open(os.path.join(ROOT, 'tools/data/dish-classes.json')))
    z = [np.load(f) for f in sorted(glob.glob(os.path.join(workdir, 'feats/*.npz')))]
    e, s = np.concatenate([a['e'] for a in z]), np.concatenate([a['s'] for a in z])
    info = [i.split('\t') for a in z for i in a['i']]
    food = np.array([classes.get(i[0].split('/', 1)[1].lower().replace(' ', '_')) or '' for i in info])
    source, split = np.array([i[0].split('/')[0] for i in info]), np.array([i[1] for i in info])
    ok = food != ''
    return e[ok], s[ok], food[ok], source[ok], split[ok]


def shipped(e, s):
    """What the other heads say about a whole photo (zero-shot.js, fusion.js), as log-probabilities."""
    read = lambda f: json.load(open(os.path.join(DATA, f)))
    vocab, emb, probe = read('vocabulary.json'), read('label-embeddings.json'), read('probe.json')
    text = np.fromfile(os.path.join(DATA, 'label-embeddings.bin'), '<f4').reshape(-1, emb['dim'])
    w = np.fromfile(os.path.join(DATA, 'probe.bin'), '<f4'); k = len(probe['classes'])
    p = log_softmax(e @ w[:k * emb['dim']].reshape(k, -1).T + w[k * emb['dim']:])
    z = log_softmax(e @ text.T * emb['logitScale'])
    for i, v in enumerate(vocab):
        if v['id'] in probe['trustedWhole'] and v['id'] in probe['classes']:
            z[:, i] = .5 * z[:, i] + .5 * p[:, probe['classes'].index(v['id'])]
    z = log_softmax(z); swin = np.exp(log_softmax(s)); sure = np.minimum(1, swin.max(1) / .5)[:, None]
    f101 = np.array([-1 if v.get('f101') is None else v['f101'] for v in vocab])
    fused = np.where(f101[None] >= 0, .72 * sure * np.log(swin[:, np.maximum(f101, 0)] + 1e-9) + (1 - .72 * sure) * z, z - sure)
    is_food = np.array([not v.get('nonFood') for v in vocab])
    return [v['id'] for v in vocab if not v.get('nonFood')], np.exp(log_softmax(fused[:, is_food]))


def features(e, s):
    return np.concatenate([e * SCALE, np.maximum(log_softmax(s), FLOOR) / 6 + 1], 1).astype(np.float32)


def fit(x, y, k, weight, epochs=40, lr=2e-3, l2=2e-4, batch=256, smooth=.05):
    rng = np.random.default_rng(0); a, b = np.zeros((x.shape[1], k), np.float32), np.zeros(k, np.float32)
    m = [np.zeros_like(a), np.zeros_like(b)]; v = [np.zeros_like(a), np.zeros_like(b)]; t = 0
    for epoch in range(epochs):
        order = rng.permutation(len(y)); step = lr * .5 * (1 + np.cos(np.pi * epoch / epochs))
        for i in range(0, len(y), batch):
            j = order[i:i + batch]; p = np.exp(log_softmax(x[j] @ a + b))
            target = np.full_like(p, smooth / k); target[np.arange(len(j)), y[j]] += 1 - smooth
            d = (p - target) * weight[j][:, None] / len(j); g = [x[j].T @ d + l2 * a, d.sum(0)]; t += 1
            for q, param in enumerate((a, b)):
                m[q] = .9 * m[q] + .1 * g[q]; v[q] = .999 * v[q] + .001 * g[q]**2
                param -= step * (m[q] / (1 - .9**t)) / (np.sqrt(v[q] / (1 - .999**t)) + 1e-8)
    return a, b


def main(workdir):
    e, s, food, source, split = load(workdir); rng = np.random.default_rng(5); r = rng.random(len(food))
    # Food-101 comes as one split; the others say which photos are for testing.
    test = np.where(source == 'ethz', r < .4, split == 'test'); val = ~test & (r > .92); train = ~test & ~val
    foods = sorted(set(food[train])); index = {f: i for i, f in enumerate(foods)}
    y = np.array([index.get(f, -1) for f in food]); x = features(e, s)
    count = np.bincount(y[train], minlength=len(foods)); weight = ((np.median(count) / np.maximum(count, 1))**.5)[y].astype(np.float32)
    a, b = fit(x[train], y[train], len(foods), weight[train])
    scales = np.abs(a).max(0) / 127; q = np.rint(a / scales).astype(np.int8)  # what ships
    logits = x @ (q * scales) + b
    old_ids, old = shipped(e, s); union = foods + [i for i in old_ids if i not in index]; at = {f: i for i, f in enumerate(union)}
    truth = np.array([at.get(f, -1) for f in food])
    base = np.zeros((len(food), len(union)), np.float32); base[:, [at[i] for i in old_ids]] = old

    def mix(w, temp, rows):
        p = np.zeros((rows.sum(), len(union)), np.float32); p[:, :len(foods)] = np.exp(log_softmax(logits[rows] / temp))
        return w * p + (1 - w) * base[rows]
    nll = lambda p, rows: -np.log(p[np.arange(len(p)), truth[rows]] + 1e-6).mean()
    seen = val & (truth >= 0)
    best = min((nll(mix(w, t, seen), seen), w, t) for w in np.arange(.4, 1, .05) for t in (.4, .5, .6, .7, .85, 1, 1.2))
    w, temp = float(best[1]), float(best[2]); final = mix(w, temp, test); before = base[test]; ty = truth[test]; ts = source[test]
    def score(p, rows):
        o = np.argsort(-p[rows], 1)[:, :5]; hit = o == ty[rows][:, None]; return hit[:, 0].mean() * 100, hit.any(1).mean() * 100
    names = {'advancedcv': 'World dishes (Food500Cap)', 'TuyenTrungLe': 'Vietnamese', 'SohlHealth': 'Indian', 'lowyisan': 'Malaysian', 'ethz': 'Food-101'}
    lines = []
    known = np.isin(food[test], old_ids)
    for label, rows in [('**All**', np.ones(len(ty), bool)), *[(names[k], ts == k) for k in names], ('Only dishes the old camera knew', known)]:
        if rows.sum():
            o1, o5 = score(before, rows); n1, n5 = score(final, rows)
            lines.append(f'| {label} | {rows.sum()} | {o1:.1f}% / {o5:.1f}% | **{n1:.1f}%** / {n5:.1f}% |')
    conf = final.max(1); right = final.argmax(1) == ty
    ece = sum(abs(right[(conf > l) & (conf <= l + .1)].mean() - conf[(conf > l) & (conf <= l + .1)].mean()) * ((conf > l) & (conf <= l + .1)).mean() for l in np.arange(0, 1, .1) if ((conf > l) & (conf <= l + .1)).any())
    print(f'{train.sum()} train, {val.sum()} val, {test.sum()} test, {len(foods)} foods, weight {w:.2f}, temperature {temp}, ECE {ece:.3f}'); print('\n'.join(lines))
    json.dump({'foods': foods, 'inputs': x.shape[1], 'embeddingScale': SCALE, 'floor': FLOOR, 'weight': round(w, 2), 'temperature': temp, 'trained': int(train.sum())}, open(os.path.join(DATA, 'dishes.json'), 'w'))
    with open(os.path.join(DATA, 'dishes.bin'), 'wb') as f:
        f.write(scales.astype('<f4').tobytes() + b.astype('<f4').tobytes() + q.T.tobytes())
    open(os.path.join(ROOT, 'eval/results/DISH_HEAD.md'), 'w').write(f"""# Can the camera name the dish?

Written by `tools/dish-head/train.py`. Top-1 / top-5 accuracy on {test.sum():,} photos kept
out of training and tuning. "Before" is the same app without the dish head.

| Photos | n | before | now |
|---|---|---|---|
{chr(10).join(lines)}

Trained on {train.sum():,} photos of {len(foods)} foods; mixing weight {w:.2f} and temperature {temp}
chosen on {val.sum():,} others. A dish outside the camera's vocabulary counts as wrong,
which is most of why "before" is low. Calibration error (ECE) {ece:.3f}.

These photos come from the same collections as the training photos, one dish to a
picture. Expect less from a phone photo of a mixed plate; see VISION_BENCH.md and
WEIGHED_PLATES.md.
""")


main(sys.argv[1])

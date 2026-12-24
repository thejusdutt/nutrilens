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
L2 = float(os.environ.get('L2', 1e-4))
TRUST = float(os.environ.get('TRUST', 1))  # how much of the older heads' log-odds the new one starts from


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


def benchmark():
    """Embeddings of the photos eval/vision-bench.mjs scores, so none is trained on."""
    import features as f
    clip = f.session('mobileclip-s2/onnx/vision_model_fp16.onnx'); out = []
    for spec in json.load(open(os.path.join(ROOT, 'eval/vision-truth.json')))['images'].values():
        path = os.path.join(ROOT, spec['file'])
        if os.path.exists(path):
            v = clip.run(None, {'pixel_values': f.prepare(f.fit(f.Image.open(path)))[0]})[0][0]; out.append(v / np.linalg.norm(v))
    return np.array(out, np.float32).reshape(-1, 512)


def twins(e, others, limit=.985):
    """Which photos are the same picture as one of `others`, or nearly: re-saved, cropped, the next frame."""
    out = np.zeros(len(e), bool)
    for i in range(0, len(e), 4096):
        out[i:i + 4096] = (e[i:i + 4096] @ others.T).max(1) > limit
    return out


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


def fit(x, y, k, weight, start, epochs=40, lr=2e-3, l2=L2, batch=256, smooth=.05):
    """Softmax regression by Adam, learning what to add to `start` (see `start_from`)."""
    rng = np.random.default_rng(0); a, b = np.zeros((x.shape[1], k), np.float32), np.zeros(k, np.float32)
    m = [np.zeros_like(a), np.zeros_like(b)]; v = [np.zeros_like(a), np.zeros_like(b)]; t = 0
    for epoch in range(epochs):
        order = rng.permutation(len(y)); step = lr * .5 * (1 + np.cos(np.pi * epoch / epochs))
        for i in range(0, len(y), batch):
            j = order[i:i + batch]; p = np.exp(log_softmax(x[j] @ a + b + start[j]))
            target = np.full_like(p, smooth / k); target[np.arange(len(j)), y[j]] += 1 - smooth
            d = (p - target) * weight[j][:, None] / len(j); g = [x[j].T @ d + l2 * a, d.sum(0)]; t += 1
            for q, param in enumerate((a, b)):
                m[q] = .9 * m[q] + .1 * g[q]; v[q] = .999 * v[q] + .001 * g[q]**2
                param -= step * (m[q] / (1 - .9**t)) / (np.sqrt(v[q] / (1 - .999**t)) + 1e-8)
    return a, b


def start_from(old, old_ids, foods):
    """Where each food's score starts: the older heads' opinion of it, nothing for a new food.

    They already name what they know well. Learning a correction to them, rather than
    everything afresh, keeps that when a food has only a handful of training photos."""
    out = np.zeros((len(old), len(foods)), np.float32); at = {f: i for i, f in enumerate(foods)}
    for i, food in enumerate(old_ids):
        if food in at:
            out[:, at[food]] = TRUST * np.log(old[:, i] / 1e-5 + 1)
    return out


def gate_inputs(old_outside, head_max):
    """Two signs that the photo shows a food the head was never taught: the other heads
    put their weight on such foods, and the head itself is unsure."""
    logit = lambda p: np.log(np.clip(p, 1e-4, 1 - 1e-4) / (1 - np.clip(p, 1e-4, 1 - 1e-4)))
    return np.stack([logit(old_outside), logit(head_max), np.ones(len(head_max))], 1)


def combine(head, old, inside, at, gate):
    """p = g · (the older heads, over the foods this one was not taught) + (1 - g) · this head"""
    outside = old[:, ~inside].sum(1); g = 1 / (1 + np.exp(-gate_inputs(outside, head.max(1)) @ gate))
    p = np.zeros((len(head), len(at)), np.float32)
    p[:, :head.shape[1]] = (1 - g)[:, None] * head; rest = old * ~inside
    p[:, OLD_AT] += (g / np.maximum(rest.sum(1), 1e-9))[:, None] * rest
    return p


def logistic(x, y, w, steps=4000, lr=.05):
    b = np.zeros(x.shape[1])
    for _ in range(steps):
        p = 1 / (1 + np.exp(-x @ b)); b -= lr * (x.T @ ((p - y) * w)) / w.sum()
    return b


def main(workdir):
    global OLD_AT
    e, s, food, source, split = load(workdir); rng = np.random.default_rng(5); r = rng.random(len(food))
    # Food-101 comes as one split; the others say which photos are for testing.
    test = np.where(source == 'ethz', r < .4, split == 'test'); val = ~test & (r > .9)
    # The collections repeat pictures. One in both training and test would score itself.
    copy = ~test & twins(e, np.concatenate([e[test], benchmark()])); val &= ~copy; train = ~test & ~val & ~copy
    copy = train & twins(e, e[val]); train &= ~copy
    print(f'{test.sum()} test photos; training kept {train.sum()} after dropping copies of test and validation photos')
    x = features(e, s); old_ids, old = shipped(e, s); old_ids = np.array(old_ids)

    def head_for(foods, rows):
        index = {f: i for i, f in enumerate(foods)}; y = np.array([index.get(f, -1) for f in food]); rows = rows & (y >= 0)
        count = np.bincount(y[rows], minlength=len(foods)); w = ((np.median(count) / np.maximum(count, 1))**.5)[y].astype(np.float32)
        return fit(x[rows], y[rows], len(foods), w[rows], start_from(old[rows], old_ids, foods))

    foods = sorted(set(food[train])); a, b = head_for(foods, train)
    scales = np.abs(a).max(0) / 127; q = np.rint(a / scales).astype(np.int8)  # what ships
    logits = x @ (q * scales) + b + start_from(old, old_ids, foods)
    index = {f: i for i, f in enumerate(foods)}
    seen = val & np.isin(food, foods); y = np.array([index.get(f, 0) for f in food])
    temp = min((.3, .4, .5, .6, .7, .85, 1), key=lambda c: -log_softmax(logits[seen] / c)[np.arange(seen.sum()), y[seen]].mean())

    # Some foods the camera already knew have no training photos. To learn when to
    # leave a photo to the older heads, hide known foods from the head and see what
    # a photo of a food it was never taught looks like.
    both = [f for f in foods if f in set(old_ids)]; rng.shuffle(both); gx, gy = [], []
    for fold in range(4):
        hidden = set(both[fold::4]); kept = [f for f in foods if f not in hidden]; ha, hb = head_for(kept, train)
        p = np.exp(log_softmax((x[val] @ ha + hb + start_from(old[val], old_ids, kept)) / temp)); inside = np.isin(old_ids, kept)
        gx.append(gate_inputs(old[val][:, ~inside].sum(1), p.max(1))); gy.append(np.isin(food[val], list(hidden)))
    gx, gy = np.concatenate(gx), np.concatenate(gy).astype(float)
    prior = .25  # a guess: one photo in four is of a food without training photos
    gate = logistic(gx, gy, np.where(gy == 1, prior / gy.mean(), (1 - prior) / (1 - gy.mean())))
    guess = 1 / (1 + np.exp(-gx @ gate)) > .5
    print(f'gate: {gate.round(2)}; leaves {guess[gy == 1].mean():.0%} of untaught and {guess[gy == 0].mean():.0%} of taught photos to the older heads')

    union = foods + [i for i in old_ids if i not in index]; at = {f: i for i, f in enumerate(union)}; OLD_AT = np.array([at[i] for i in old_ids])
    truth = np.array([at.get(f, -1) for f in food]); inside = np.isin(old_ids, foods)
    base = np.zeros((len(food), len(union)), np.float32); base[:, OLD_AT] = old
    # What to compare settings (TRUST, L2) by. Never the test photos.
    pv = combine(np.exp(log_softmax(logits[val] / temp)), old[val], inside, at, gate); hv = pv.argmax(1) == truth[val]; kv = np.isin(food[val], old_ids)
    print(f'validation: top-1 {hv.mean():.3f}, foods the old camera knew {hv[kv].mean():.3f} (before {(base[val].argmax(1) == truth[val])[kv].mean():.3f})')
    final = combine(np.exp(log_softmax(logits[test] / temp)), old[test], inside, at, gate); before = base[test]; ty = truth[test]; ts = source[test]

    def score(p, rows):
        o = np.argsort(-p[rows], 1)[:, :5]; hit = o == ty[rows][:, None]; return hit[:, 0].mean() * 100, hit.any(1).mean() * 100
    names = {'advancedcv': 'World dishes (Food500Cap)', 'TuyenTrungLe': 'Vietnamese', 'SohlHealth': 'Indian', 'lowyisan': 'Malaysian', 'ethz': 'Food-101', 'everyday': 'Fruit, vegetables, everyday foods'}
    lines = []
    for label, rows in [('**All**', np.ones(len(ty), bool)), *[(names[k], ts == k) for k in names], ('Only foods the old camera knew', np.isin(food[test], old_ids))]:
        if rows.sum():
            o1, o5 = score(before, rows); n1, n5 = score(final, rows)
            lines.append(f'| {label} | {rows.sum():,} | {o1:.1f}% / {o5:.1f}% | **{n1:.1f}%** / {n5:.1f}% |')
    # The gate's own test: known foods hidden from the head, on test photos.
    hid = []
    for fold in range(4):
        hidden = set(both[fold::4]); kept = [f for f in foods if f not in hidden]; ha, hb = head_for(kept, train)
        rows = test & np.isin(food, list(hidden)); ins = np.isin(old_ids, kept); u = kept + [i for i in old_ids if i not in set(kept)]; pos = {f: i for i, f in enumerate(u)}
        OLD_AT = np.array([pos[i] for i in old_ids]); p = combine(np.exp(log_softmax((x[rows] @ ha + hb + start_from(old[rows], old_ids, kept)) / temp)), old[rows], ins, pos, gate)
        t = np.array([pos[f] for f in food[rows]]); o = np.argsort(-p, 1)[:, :5]; po = old[rows]; to = np.array([list(old_ids).index(f) for f in food[rows]]); oo = np.argsort(-po, 1)[:, :5]
        hid.append(np.stack([oo[:, 0] == to, (oo == to[:, None]).any(1), o[:, 0] == t, (o == t[:, None]).any(1)], 1))
    h = np.concatenate(hid).mean(0) * 100
    lines.append(f'| Known foods, hidden from training | {sum(map(len, hid)):,} | {h[0]:.1f}% / {h[1]:.1f}% | **{h[2]:.1f}%** / {h[3]:.1f}% |')
    conf = final.max(1); right = final.argmax(1) == ty; bins = [(conf > l) & (conf <= l + .1) for l in np.arange(0, 1, .1)]
    ece = sum(abs(right[k].mean() - conf[k].mean()) * k.mean() for k in bins if k.any())
    print(f'{train.sum()} train, {val.sum()} val, {test.sum()} test, {len(foods)} foods, trust {TRUST}, temperature {temp}, ECE {ece:.3f}'); print('\n'.join(lines))
    if '--dry' in sys.argv:
        return
    json.dump({'foods': foods, 'inputs': x.shape[1], 'embeddingScale': SCALE, 'floor': FLOOR, 'trust': TRUST, 'temperature': temp, 'gate': [round(float(g), 4) for g in gate], 'trained': int(train.sum())}, open(os.path.join(DATA, 'dishes.json'), 'w'))
    with open(os.path.join(DATA, 'dishes.bin'), 'wb') as f:
        f.write(scales.astype('<f4').tobytes() + b.astype('<f4').tobytes() + q.T.tobytes())
    open(os.path.join(ROOT, 'eval/results/DISH_HEAD.md'), 'w').write(f"""# Can the camera name the dish?

Written by `tools/dish-head/train.py`. Top-1 / top-5 accuracy on {test.sum():,} photos kept
out of training and tuning, near-copies included. "Before" is the same app without the dish head.

| Photos | n | before | now |
|---|---|---|---|
{chr(10).join(lines)}

Trained on {train.sum():,} photos of {len(foods)} foods; settings chosen on {val.sum():,} others. A dish
outside the camera's vocabulary counts as wrong, which is most of why "before" is
low. Calibration error (ECE) {ece:.3f}.

The last row answers what happens to foods the camera knew but that have no
training photos: known foods were hidden from the head, a quarter at a time.

These photos come from the same collections as the training photos, mostly one dish
to a picture. Expect less from a phone photo of a mixed plate; see VISION_BENCH.md
and WEIGHED_PLATES.md.
""")


main(sys.argv[1])

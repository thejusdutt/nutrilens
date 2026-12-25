"""Train the head that names whole dishes, and measure it on photos it never saw.

Called by heads.py, which leaves what the tuned camera sees in <workdir>/dish-views.npz.
A photo's label becomes a food the app has through tools/data/dish-classes.json. The
split is labels.dish_split: train; validation, which picks the temperature; test, which
only the report sees.

Writes app/public/data/dishes.{json,bin} and eval/results/DISH_HEAD.md
"""
import json, os, sys
import numpy as np
import torch
from labels import dish_split

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
DATA = os.path.join(ROOT, 'app/public/data')
HIDDEN, DROPOUT, DECAY = int(os.environ.get('HIDDEN', 768)), .5, .05
BALANCE = .5  # 0: every photo counts the same; 1: every food does, however many photos it has
TRUST = float(os.environ.get('TRUST', 1))  # how much of the older heads' log-odds the new one starts from


# The same photos with the 72 MB model this one replaced (December 2026).
BEFORE = {'**All**': '78.1% / 93.9%', 'World dishes (Food500Cap)': '68.4% / 91.3%', 'Vietnamese': '85.6% / 97.1%', 'Indian': '91.6% / 97.8%', 'Malaysian': '81.5% / 93.8%', 'Food-101': '90.5% / 97.4%', 'Fruit, vegetables, everyday foods': '90.9% / 96.9%', 'Only foods the old camera knew': '86.3% / 95.6%', 'Known foods, hidden from training': '68.0% / 91.9%'}


def log_softmax(x):
    x = x - x.max(1, keepdims=True)
    return x - np.log(np.exp(x).sum(1, keepdims=True))


def load(workdir):
    """Features, embeddings and labels of the dish photos, random crops of them after the photos themselves."""
    z = np.load(os.path.join(workdir, 'dish-views.npz')); ds = dish_split(workdir); info = [i.split('|', 2)[2] for i in z['i']]
    order = np.argsort(z['view'], kind='stable'); f, e, info = z['f'][order].astype(np.float32), z['e'][order].astype(np.float32), [info[k] for k in order]
    food = np.array([ds[i][0] if i in ds else '' for i in info]); ok = food != ''; source = np.array([i.split('/')[0] for i in info])
    return f[ok] * float(z['scale']), e[ok], food[ok], source[ok], z['part'][order][ok], z['view'][order][ok], np.where(ok)[0], order, float(z['scale'])


def shipped(e):
    """What the older heads say about a whole photo (zero-shot.js, fusion.js), as probabilities."""
    read = lambda f: json.load(open(os.path.join(DATA, f)))
    vocab, emb, probe = read('vocabulary.json'), read('label-embeddings.json'), read('probe.json')
    text = np.fromfile(os.path.join(DATA, 'label-embeddings.bin'), '<f4').reshape(-1, emb['dim'])
    w = np.fromfile(os.path.join(DATA, 'probe.bin'), '<f4'); k = len(probe['classes'])
    p = log_softmax(e @ w[:k * emb['dim']].reshape(k, -1).T + w[k * emb['dim']:])
    z = log_softmax(e @ text.T * emb['logitScale'])
    for i, v in enumerate(vocab):
        if v['id'] in probe['trustedWhole'] and v['id'] in probe['classes']:
            z[:, i] = .5 * z[:, i] + .5 * p[:, probe['classes'].index(v['id'])]
    z = log_softmax(z); is_food = np.array([not v.get('nonFood') for v in vocab])
    return [v['id'] for v in vocab if not v.get('nonFood')], np.exp(log_softmax(z[:, is_food]))


def forward(p, x):
    """One hidden layer beside a direct linear path: (x·W + b)₊·V + x·U + c."""
    w, b, v, u, c = p
    return np.maximum(x @ w + b, 0) @ v + x @ u + c


def fit(x, y, k, weight, start, epochs=12, lr=1e-3, batch=256, smooth=.05):
    """Softmax regression by AdamW, learning what to add to `start` (see `start_from`)."""
    torch.manual_seed(0); g = torch.nn; w, v, u = g.Linear(x.shape[1], HIDDEN), g.Linear(HIDDEN, k, bias=False), g.Linear(x.shape[1], k)
    for m in (v, u):
        m.weight.data *= 0
    u.bias.data *= 0; params = [*w.parameters(), *v.parameters(), *u.parameters()]; opt = torch.optim.AdamW(params, lr, weight_decay=DECAY); s = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    x, y, weight, start = map(torch.tensor, (x, y, weight, start))
    for _ in range(epochs):
        for j in torch.randperm(len(y)).split(batch):
            h = g.functional.dropout(w(x[j]).relu(), DROPOUT); loss = (g.functional.cross_entropy(v(h) + u(x[j]) + start[j], y[j], reduction='none', label_smoothing=smooth) * weight[j]).mean()
            opt.zero_grad(); loss.backward(); opt.step()
        s.step()
    f = lambda a: a.detach().numpy().astype(np.float32)
    return [f(w.weight).T, f(w.bias), f(v.weight).T, f(u.weight).T, f(u.bias)]


def eight_bits(a):
    """A matrix as int8 with one scale per column, and what that comes back as."""
    scale = np.maximum(np.abs(a).max(0), 1e-9).astype(np.float32) / 127; q = np.rint(a / scale).astype(np.int8)
    return q, scale, q * scale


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
    x, e, food, source, part, view, kept_rows, order, kept_scale = load(workdir); rng = np.random.default_rng(5)
    test, val, train = (part == 'test') & (view == 0), (part == 'val') & (view == 0), part == 'train'
    print(f'{test.sum()} test photos, {val.sum()} validation, {train.sum()} training views')
    old_ids, old = shipped(e); old_ids = np.array(old_ids)

    def head_for(foods, rows):
        index = {f: i for i, f in enumerate(foods)}; y = np.array([index.get(f, -1) for f in food]); rows = rows & (y >= 0)
        count = np.bincount(y[rows], minlength=len(foods)); w = ((np.median(count) / np.maximum(count, 1))**BALANCE)[y].astype(np.float32)
        return fit(x[rows], y[rows], len(foods), w[rows], start_from(old[rows], old_ids, foods))

    foods = sorted(set(food[train])); assert len(foods) == len(torch.load(os.path.join(workdir, 'camera-whole.pt'), weights_only=True)['dish.bias']); both = [f for f in foods if f in set(old_ids)]; rng.shuffle(both)
    keeps = [foods] + [[f for f in foods if f not in set(both[n::4])] for n in range(4)]  # four stand-ins with a quarter of the known foods hidden
    fitted = [None] + [head_for(k, train) for k in keeps[1:]]
    # What ships is the layer the camera learned its food with: one trained afterwards, on
    # photos the camera knows by heart by then, named 4% fewer of the test photos.
    camera = torch.load(os.path.join(workdir, 'camera-whole.pt'), weights_only=True); scale = 4.; x = x / kept_scale * scale
    (uq, us, u), c = eight_bits(camera['dish.weight'].numpy().T), camera['dish.bias'].numpy(); logits = x @ u + c
    # Foods that got photos after the camera was trained: a row each, learned against the rows that are there.
    z = np.load(os.path.join(workdir, 'indian-views.npz')); new = sorted({n for n, p in zip(z['name'], z['part']) if n and p == 'train'} - set(foods)); fx = z['f'].astype(np.float32) * scale; take = np.isin(z['name'], new) & (z['part'] == 'train'); some = np.random.default_rng(1).permutation(np.where(train)[0])[:25000]
    X = torch.tensor(np.concatenate([fx[take], x[some]])); Y = torch.tensor(np.concatenate([[len(foods) + new.index(n) for n in z['name'][take]], [foods.index(f) for f in food[some]]])); base = X @ torch.tensor(u) + torch.tensor(c); row = torch.nn.Linear(X.shape[1], len(new)); row.weight.data *= 0; row.bias.data[:] = -5; o = torch.optim.AdamW(row.parameters(), 1e-3, weight_decay=.1); torch.manual_seed(0)
    rate = torch.where(Y >= len(foods), 3., 1.)
    for _ in range(12):
        for j in torch.randperm(len(Y)).split(256):
            loss = (torch.nn.functional.cross_entropy(torch.cat([base[j], row(X[j])], 1), Y[j], reduction='none', label_smoothing=.05) * rate[j]).mean(); o.zero_grad(); loss.backward(); o.step()
    was = foods; (uq2, us2, u2), c2 = eight_bits(row.weight.data.numpy().T), row.bias.data.numpy(); uq, us, u, c = np.concatenate([uq, uq2], 1), np.concatenate([us, us2]), np.concatenate([u, u2], 1), np.concatenate([c, c2]); foods = foods + new; logits = x @ u + c
    v = np.isin(z['name'], new) & (z['part'] == 'val') & (z['view'] == 0); guess_ = (fx[v] @ u + c).argmax(1); print('new foods:', new, 'named right', {n: f"{np.mean(guess_[z['name'][v] == n] == foods.index(n)):.0%} of {(z['name'][v] == n).sum()}" for n in new}, '; old ones lost to them', f'{np.mean((logits[test]).argmax(1) >= len(was)):.1%}')
    index = {f: i for i, f in enumerate(foods)}
    seen = val & np.isin(food, foods); y = np.array([index.get(f, 0) for f in food])
    temp = min((.3, .4, .5, .6, .7, .85, 1, 1.2, 1.5), key=lambda c: -log_softmax(logits[seen] / c)[np.arange(seen.sum()), y[seen]].mean())

    # Some foods the camera already knew have no training photos. To learn when to
    # leave a photo to the older heads, hide known foods from the head and see what
    # a photo of a food it was never taught looks like.
    gx, gy = [], []
    folds = []
    for fold in range(4):
        hidden = set(both[fold::4]); kept = keeps[fold + 1]; h = fitted[fold + 1]; folds.append((hidden, kept, h))
        p = np.exp(log_softmax((forward(h, x[val] / scale * kept_scale) + start_from(old[val], old_ids, kept)) / temp)); inside = np.isin(old_ids, kept)
        gx.append(gate_inputs(old[val][:, ~inside].sum(1), p.max(1))); gy.append(np.isin(food[val], list(hidden)))
    gx, gy = np.concatenate(gx), np.concatenate(gy).astype(float)
    prior = .25  # a guess: one photo in four is of a food without training photos
    gate = logistic(gx, gy, np.where(gy == 1, prior / gy.mean(), (1 - prior) / (1 - gy.mean())))
    guess = 1 / (1 + np.exp(-gx @ gate)) > .5
    print(f'gate: {gate.round(2)}; leaves {guess[gy == 1].mean():.0%} of untaught and {guess[gy == 0].mean():.0%} of taught photos to the older heads')

    union = foods + [i for i in old_ids if i not in index]; at = {f: i for i, f in enumerate(union)}; OLD_AT = np.array([at[i] for i in old_ids])
    truth = np.array([at.get(f, -1) for f in food]); inside = np.isin(old_ids, foods)
    # What to compare settings by. Never the test photos.
    pv = combine(np.exp(log_softmax(logits[val] / temp)), old[val], inside, at, gate); hv = pv.argmax(1) == truth[val]; kv = np.isin(food[val], old_ids)
    print(f'validation: top-1 {hv.mean():.3f}, foods the old camera knew {hv[kv].mean():.3f}')
    final = combine(np.exp(log_softmax(logits[test] / temp)), old[test], inside, at, gate); ty = truth[test]; ts = source[test]

    def score(p, rows):
        o = np.argsort(-p[rows], 1)[:, :5]; hit = o == ty[rows][:, None]; return hit[:, 0].mean() * 100, hit.any(1).mean() * 100
    names = {'advancedcv': 'World dishes (Food500Cap)', 'TuyenTrungLe': 'Vietnamese', 'SohlHealth': 'Indian', 'lowyisan': 'Malaysian', 'ethz': 'Food-101', 'everyday': 'Fruit, vegetables, everyday foods'}
    lines = []
    for label, rows in [('**All**', np.ones(len(ty), bool)), *[(names[k], ts == k) for k in names], ('Only foods the old camera knew', np.isin(food[test], old_ids))]:
        if rows.sum():
            n1, n5 = score(final, rows); lines.append(f'| {label} | {rows.sum():,} | {BEFORE[label]} | **{n1:.1f}%** / {n5:.1f}% |')
    # The gate's own test: known foods hidden from the head, on test photos.
    hid = []
    for hidden, kept, h in folds:
        rows = test & np.isin(food, list(hidden)); ins = np.isin(old_ids, kept); u = kept + [i for i in old_ids if i not in set(kept)]; pos = {f: i for i, f in enumerate(u)}
        OLD_AT = np.array([pos[i] for i in old_ids]); p = combine(np.exp(log_softmax((forward(h, x[rows] / scale * kept_scale) + start_from(old[rows], old_ids, kept)) / temp)), old[rows], ins, pos, gate)
        t = np.array([pos[f] for f in food[rows]]); o = np.argsort(-p, 1)[:, :5]
        hid.append(np.stack([o[:, 0] == t, (o == t[:, None]).any(1)], 1))
    h = np.concatenate(hid).mean(0) * 100
    lines.append(f'| Known foods, hidden from training | {sum(map(len, hid)):,} | {BEFORE["Known foods, hidden from training"]} | **{h[0]:.1f}%** / {h[1]:.1f}% |')
    conf = final.max(1); right = final.argmax(1) == ty; bins = [(conf > l) & (conf <= l + .1) for l in np.arange(0, 1, .1)]
    ece = sum(abs(right[k].mean() - conf[k].mean()) * k.mean() for k in bins if k.any())
    print(f'{train.sum()} train, {val.sum()} val, {test.sum()} test, {len(foods)} foods, temperature {temp}, ECE {ece:.3f}'); print('\n'.join(lines))
    # heads.py wants to know how sure this head is about every photo, everyday plates included.
    OLD_AT = np.array([at[i] for i in old_ids]); o = np.load(os.path.join(workdir, 'other-views.npz'))
    u_ = uq * us
    def sure(x, old):
        return combine(np.exp(log_softmax((x @ u_ + c) / temp)), old, inside, at, gate).max(1)
    here = np.zeros(len(order), np.float32); here[order[kept_rows]] = sure(x, old)
    np.savez(os.path.join(workdir, 'dish-sure.npz'), dish=here, other=sure(o['f'].astype(np.float32) * scale, shipped(o['e'].astype(np.float32))[1]))
    if '--dry' in sys.argv:
        return
    json.dump({'foods': foods, 'inputs': x.shape[1], 'scale': scale, 'temperature': temp, 'gate': [round(float(g), 4) for g in gate], 'trained': int(train.sum())}, open(os.path.join(DATA, 'dishes.json'), 'w'))
    with open(os.path.join(DATA, 'dishes.bin'), 'wb') as f:
        for a in (us, c):
            f.write(a.astype('<f4').tobytes())
        f.write(uq.T.tobytes())  # one row per food, so the app reads each sum in order
    open(os.path.join(ROOT, 'eval/results/DISH_HEAD.md'), 'w').write(f"""# Can the camera name the dish?

Written by `tools/camera/heads.py`. Top-1 / top-5 accuracy on {test.sum():,} photos kept
out of training and tuning, near-copies included. "Before" is the same head on the 72 MB
model this 13 MB one replaced.

| Photos | n | before | now |
|---|---|---|---|
{chr(10).join(lines)}

Trained on {train.sum():,} views of {(train & (view == 0)).sum():,} photos of {len(foods)} foods; settings chosen on {val.sum():,} others.
Calibration error (ECE) {ece:.3f}.

The last row answers what happens to foods the camera knew but that have no
training photos: known foods were hidden from the head, a quarter at a time.

These photos come from the same collections as the training photos, mostly one dish
to a picture. Expect less from a phone photo of a mixed plate; see VISION_BENCH.md
and WEIGHED_PLATES.md.
""")


if __name__ == '__main__':
    main(sys.argv[1])

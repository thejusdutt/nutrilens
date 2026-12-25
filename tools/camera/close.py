"""Teaches the camera what small piles and bowls look like from near: app/public/data/close.{json,bin}.

marked.txt says what lies where on 947 photos. Each is looked at in pieces: around every food at
several distances, at random, and the way the app does it (closerLooks in
packages/food-recognition/src/close-head.js; keep GRID and CORNER as there). A food is in a piece
when most of it is. One layer learns to name what is in a piece; how much the two best pieces and
the dish they surround count is then weighed on the fifth of the photos that layer had not seen, and
the layer that ships learns from all of them.

Usage: python close.py <workdir>     after export.py; needs the two Indian sets (fetch.py) and Food500Cap
"""
import collections, io, json, os, re, subprocess, sys
import numpy as np
import pyarrow.parquet as pq
import torch
from PIL import Image
from labels import HERE, ROOT, sealed

nn, F = torch.nn, torch.nn.functional
GRID, STEP, CORNER = .42, .62, .62
MIN_PHOTOS, MIN_PROB, MIN_ELSE = 12, .42, .7
SKIP = {'Main', 'Other', 'Fresh herbs', 'Green chilli'}  # the last two weigh nothing
# The groups of COMPANY in close-head.js, by the name of the largest food on the photo.
COMPANY = [r'Dosa|Uttapam', r'Idli|Vada|Upma|Pongal|Poha', r'Samosa|Pakora|Vada pav|Dhokla', r'Bhatura|Poori|Chana|Curry|curry|Dal|Rajma|Naan|Chapati|Paratha|Pav bhaji|Bread roll', r'rice|Biryani']
SAVED_AS = {'Dry chutney powder': 'Chutney powder'}


def photo(workdir, key):
    kind, at = ('ind', key[7:].rsplit(':', 1)[0]) if key.startswith('indian|') else ('ds', key.split('→')[2]); b, g, k = at.rsplit(':', 2)
    v = pq.ParquetFile(os.path.join(workdir, kind, b)).read_row_group(int(g), columns=['image']).column('image')[int(k)].as_py(); return Image.open(io.BytesIO(v['bytes'] if isinstance(v, dict) else v)).convert('RGB')


def pieces(w, h, boxes, rng, held):
    s = min(w, h); out = []
    def add(kind, cx, cy, k):
        k = min(k, s); out.append([kind, round(min(max(0, cx - k / 2), w - k)), round(min(max(0, cy - k / 2), h - k)), round(k)])
    for n, x1, y1, x2, y2 in boxes:
        b = max((x2 - x1) * w, (y2 - y1) * h) / 100
        for _ in range(1 if n == 'Main' else 2 + int(rng.random() < .3)):
            k = min(max(b * rng.uniform(1.05, 2.6), .2 * s), .72 * s); j = max(0, k - b * .6) * .25; add('food', (x1 + x2) * w / 200 + rng.uniform(-j, j), (y1 + y2) * h / 200 + rng.uniform(-j, j), k)
    for _ in range(2):
        k = rng.uniform(.25, .7) * s; add('any', rng.uniform(k / 2, w - k / 2), rng.uniform(k / 2, h - k / 2), k)
    for kind, size in (('grid', GRID), ('corner', CORNER)):
        k = size * s; n = [2, 2] if kind == 'corner' else [max(2, int(np.ceil((v - k) / (k * STEP))) + 1) for v in (w, h)]
        for a in range(n[0]):
            for b in range(n[1]):
                if held or kind == 'corner' or rng.random() < .35:
                    add(kind, k / 2 + a * (w - k) / (n[0] - 1), k / 2 + b * (h - k) / (n[1] - 1), k)
    return out


def fit(X, Y, weight, epochs=14):
    torch.manual_seed(0); m = nn.Sequential(nn.Dropout(.25), nn.Linear(X.shape[1], Y.shape[1])); m[1].weight.data *= 0; m[1].bias.data[:] = -5; X, Y, weight = torch.tensor(X), torch.tensor(Y).float(), torch.tensor(weight); o = torch.optim.AdamW(m.parameters(), 1e-3, weight_decay=.05); s = torch.optim.lr_scheduler.CosineAnnealingLR(o, epochs)
    for _ in range(epochs):
        for j in torch.randperm(len(X)).split(256):
            l = F.binary_cross_entropy_with_logits(m(X[j]), Y[j].clamp(0) * .98 + .001, reduction='none') * (Y[j] >= 0); l = (l.sum(1) * weight[j]).mean(); o.zero_grad(); l.backward(); o.step()
        s.step()
    return m.eval()[1]


def logistic(x, y, l=.3):
    m, s = x.mean(0), x.std(0) + 1e-6; z = np.c_[(x - m) / s, np.ones(len(x))]; b = np.zeros(z.shape[1]); b[-1] = np.log(y.mean() / (1 - y.mean()))
    for _ in range(30):
        p = 1 / (1 + np.exp(-z @ b)); d = np.linalg.solve(z.T @ (z * (p * (1 - p))[:, None]) + l * np.eye(len(b)), z.T @ (y - p) - l * np.r_[b[:-1], 0]); b += d * min(1, 1 / np.abs(d).max())
    return np.r_[b[:-1] / s, b[-1] - (b[:-1] * m / s).sum()]


def main(workdir):
    rng = np.random.default_rng(4); marked = {}; skip = sealed(); os.makedirs(os.path.join(workdir, 'close'), exist_ok=True)
    for l in open(os.path.join(HERE, 'marked.txt'), encoding='utf-8'):
        if ' = ' in l and l[0] != '#':
            key, foods = l.rstrip('\n').split(' = '); assert key not in skip; marked[key] = [(m[1], *map(int, m.groups()[1:])) for m in (re.match(r'(.+?) (\d+) (\d+) (\d+) (\d+)$', f) for f in foods.split('; '))]
    count = collections.Counter(n for v in marked.values() for n in {f[0] for f in v}); names = [n for n, c in count.most_common() if c >= MIN_PHOTOS and n not in SKIP]; at = {n: i for i, n in enumerate(names)}
    jobs, rows = [], []
    for i, (key, boxes) in enumerate(marked.items()):
        path = os.path.join(workdir, 'close', f'{i}.jpg'); im = photo(workdir, key); im.thumbnail((1024, 1024)); im.save(path, quality=92); w, h = im.size; p = pieces(w, h, boxes, rng, i % 5 == 0); jobs.append([path, w, h, p])
        for kind, x, y, s in p:
            label = np.zeros(len(names), np.int8); sure = 1.5 if kind == 'food' else 1.
            for n, x1, y1, x2, y2 in boxes:
                x1, x2, y1, y2 = x1 * w / 100, x2 * w / 100, y1 * h / 100, y2 * h / 100; over = max(0, min(x2, x + s) - max(x1, x)) * max(0, min(y2, y + s) - max(y1, y)); part, share = over / ((x2 - x1) * (y2 - y1)), over / s**2
                if n in at:
                    v = 1 if part > .6 and share > .015 or share > .35 else 0 if part < .12 or share < .004 else -1; c = at[n]; label[c] = 1 if 1 in (v, label[c]) else -1 if -1 in (v, label[c]) else 0
                elif n == 'Other' and part > .3:
                    sure = .3
            rows.append((i, kind, label, sure))
    lst, out = os.path.join(workdir, 'close/pieces.json'), os.path.join(workdir, 'close/seen'); json.dump(jobs, open(lst, 'w'))
    for r in [subprocess.Popen(['node', os.path.join(HERE, 'look.mjs'), lst, out, str(k), '4']) for k in range(4)]:
        assert r.wait() == 0
    X = np.zeros((len(rows), 1024), np.float32)
    for k in range(4):
        X[json.load(open(f'{out}.{k}.json'))] = np.fromfile(f'{out}.{k}.bin', np.float32).reshape(-1, 1024)
    who, kind, Y, sure = np.array([r[0] for r in rows]), np.array([r[1] for r in rows]), np.stack([r[2] for r in rows]), np.array([r[3] for r in rows], np.float32); held = who % 5 == 0; scale = round(float(1 / X[::9].std()), 6); X *= scale

    # --- how much each sign counts, on photos the layer did not learn from ---
    m = fit(X[~held], Y[~held], sure[~held]); S = np.clip(m(torch.tensor(X[held])).detach().numpy(), -9.21, 9.21); hw, hk = who[held], kind[held]; photos = list(marked.values()); big = [max(v, key=lambda f: (f[3] - f[1]) * (f[4] - f[2]))[0] for v in photos]; group = [next((g for g, r in enumerate(COMPANY) if re.search(r, n)), len(COMPANY)) for n in big]
    def company(rows):
        c = np.zeros((len(COMPANY) + 1, len(names))); n = np.zeros(len(COMPANY) + 1)
        for i in rows:
            n[group[i]] += 1
            for f in {f[0] for f in photos[i]} - {big[i]}:
                if f in at:
                    c[group[i], at[f]] += 1
        return np.log((c + 4 * (c.sum(0) + .5) / (n.sum() + 1)) / (n[:, None] + 4))
    beside = company([i for i in range(len(photos)) if i % 5]); x, y, fold = [], [], []
    for i in range(0, len(photos), 5):
        best = np.sort(S[(hw == i) & (hk == 'grid')], 0)[::-1]; there = {f[0] for f in photos[i]}
        for n, c in at.items():
            if n != big[i]:
                x.append([best[0, c], best[min(1, len(best) - 1), c], beside[group[i], c]]); y.append(n in there); fold.append(i // 5 % 5)
    x, y, fold = np.array(x), np.array(y, float), np.array(fold); p = np.zeros(len(y))
    for k in range(5):
        b = logistic(x[fold != k], y[fold != k]); p[fold == k] = 1 / (1 + np.exp(-(x[fold == k] @ b[:-1] + b[-1])))
    hit = ((p >= MIN_PROB) & (y == 1)).sum(); print(f'photos left out: {hit / y.sum():.0%} of the sides found, {hit / (p >= MIN_PROB).sum():.0%} of those listed are there')

    m = fit(X, Y, sure); w, bias = m.weight.data.numpy(), m.bias.data.numpy(); s = np.abs(w).max(1) / 127; beside = company(range(len(photos))); slug = lambda n: 'cam:' + SAVED_AS.get(n, n).lower().replace(' ', '-'); data = os.path.join(ROOT, 'app/public/data/')
    json.dump(dict(inputs=1024, scale=scale, weights=[round(float(v), 3) for v in logistic(x, y)], minProb=MIN_PROB, minElse=MIN_ELSE, foods=[dict(id=slug(n), company=[round(float(v), 2) for v in beside[:, c]]) for n, c in at.items()]), open(data + 'close.json', 'w'))
    open(data + 'close.bin', 'wb').write(s.astype('<f4').tobytes() + bias.astype('<f4').tobytes() + np.rint(w / s[:, None]).astype(np.int8).tobytes())


if __name__ == '__main__':
    main(sys.argv[1])

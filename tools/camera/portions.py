"""How much is on the plate: app/public/data/size.{json,bin}, which says it for the photo as a whole.

Every photo whose calories and macros are known (judged one by one by Claude, or weighed) is looked at
twice, in its middle and squeezed as a whole, by the camera and by the 72 MB model that came before
it. A new photo is judged by comparing it with all of them (kernel ridge regression). That reader
is far too large for a phone, so it teaches a small one: it judges photos nobody has judged, 82,000
dishes and 6,000 of people's own meals, and the small one learns to say the same from what the
camera alone sees. About half of what the large model adds survives that.

Usage: python portions.py <workdir>     after heads.py; needs the photos (fetch.py) and features.py's model
  in <workdir>/large.onnx, with what it saw of the dishes in <workdir>/feats
"""
import glob, json, os, subprocess, sys
import numpy as np
import torch
from close import photo
from labels import HERE, NAMES, ROOT, SEEN, WORLD, held_out, sealed
from heads import eight_bits

nn = torch.nn
FLOOR, HIDDEN = 5, 64
# Of the kernels on what the two models see, the share of the large one's, and how much a single photo is
# distrusted: chosen on the open halves of the tests.
WIDTH, WIDTH_LARGE, LARGE, RIDGE = 1., .25, .65, .1
WEIGHED, LARGER = .5, .5  # a weighed canteen plate counts half; a photo counts with the root of its calories
ONE_LOOK = dict(daily=12000, fr=25000, side=6000, overhead=5000)  # views only the camera saw
MEALS = 6000
unit = lambda x: x / np.linalg.norm(x, axis=1, keepdims=True)


def judged(workdir):
    """[file, [kcal, protein, carbs, fat], weighed?]"""
    macros = json.load(open(os.path.join(HERE, 'macros.json'))); out = []; folder = os.path.join(workdir, 'judged'); os.makedirs(folder, exist_ok=True); test = sealed()
    for f, foods in SEEN.items():
        out.append([os.path.join(workdir, 'daily', f), [sum(macros[NAMES[k]][j] * g / 100 for k, g, _ in foods) for j in range(4)], False])
    for n, (key, (w, _, _)) in enumerate(WORLD.items()):
        key = key if '→' in key else 'indian|' + key; path = os.path.join(folder, f'{n}.jpg'); assert key not in test
        if not os.path.exists(path):
            im = photo(workdir, key); im.thumbnail((1024, 1024)); im.save(path, quality=92)
        out.append([path, w, False])
    plates = json.load(open(os.path.join(workdir, 'n5k/meta.json'))); train = sorted(i for i, v in plates.items() if v['split'] != 'test'); np.random.default_rng(1).shuffle(train)
    return out + [[os.path.join(workdir, 'n5k', i + '.png'), [plates[i][k] for k in ('kcal', 'protein', 'carb', 'fat')], True] for i in train[:700]]


def looks(workdir, name, files):
    """What both models see of each photo: the camera's features and the large model's embedding, two looks in one."""
    lst, out = os.path.join(workdir, f'judged/{name}.json'), os.path.join(workdir, f'judged/{name}'); json.dump([[f, 1, 1, [['middle', 0, 0, 0], ['whole', 0, 0, 0]]] for f in files], open(lst, 'w')); both = []
    for model, wide in (('', 1024), (os.path.join(workdir, 'large.onnx'), 512)):
        tag = out + ('-large' if model else ''); X = np.zeros((2 * len(files), wide), np.float32)
        for r in [subprocess.Popen(['node', os.path.join(HERE, 'look.mjs'), lst, tag, str(k), '4'] + [model] * bool(model)) for k in range(4)]:
            assert r.wait() == 0
        for k in range(4):
            X[json.load(open(f'{tag}.{k}.json'))] = np.fromfile(f'{tag}.{k}.bin', np.float32).reshape(-1, wide)
        both.append(unit(unit(X[::2]) + unit(X[1::2])) if model else unit(X[::2] + X[1::2]))
    return both


def main(workdir):
    J = judged(workdir); U, V = looks(workdir, 'judged', [f for f, _, _ in J]); Y = np.array([y for _, y, _ in J]); Z = np.log(Y + FLOOR); w = np.where([v for _, _, v in J], WEIGHED, 1.) * np.clip(Y[:, 0] / 350, .3, 3)**LARGER
    mean, middle = np.average(Z, axis=0, weights=w), V.mean(0); spread = np.sqrt(((V - middle)**2).sum(1).mean()); C = (V - middle) / spread
    camera = lambda a: np.exp(-WIDTH * np.maximum(0, 2 - 2 * a @ U.T))
    def large(b):
        d = (b - middle) / spread; return np.exp(-WIDTH_LARGE * np.maximum(0, (d**2).sum(1)[:, None] + (C**2).sum(1)[None] - 2 * d @ C.T))
    alone = np.linalg.solve(camera(U) + RIDGE * np.diag(1 / w), Z - mean); both = np.linalg.solve((1 - LARGE) * camera(U) + LARGE * large(V) + RIDGE * np.diag(1 / w), Z - mean)
    def teacher(a, b=None):
        return np.concatenate([(camera(a[k:k + 4000]) @ alone if b is None else ((1 - LARGE) * camera(a[k:k + 4000]) + LARGE * large(b[k:k + 4000])) @ both) + mean for k in range(0, len(a), 4000)])

    # --- photos nobody has judged ---
    away, strangers = held_out(); rng = np.random.default_rng(0); meals = [f for f in sorted(os.listdir(os.path.join(workdir, 'daily'))) if f.endswith('.jpg') and f not in away and f.rsplit('_', 1)[0] not in strangers and f not in SEEN]; rng.shuffle(meals)
    mu, mv = looks(workdir, 'meals', [os.path.join(workdir, 'daily', f) for f in meals[:MEALS]])
    z = np.load(os.path.join(workdir, 'seen1.npz')); info = [str(i) for i in z['i']]; kind = np.array([i.split('|')[0] for i in info]); saw = {str(i): e for f in glob.glob(os.path.join(workdir, 'feats/*.npz')) for q in [np.load(f)] for i, e in zip(q['i'], q['e'])}
    d = [k for k, i in enumerate(info) if i.startswith('dish|0|') and i.split('|', 2)[2] in saw]; du, dv = unit(z['f'][d].astype(np.float32)), unit(np.array([saw[info[k].split('|', 2)[2]] for k in d], np.float32))
    rest = np.sort(np.concatenate([rng.permutation(np.where(kind == k)[0])[:n] for k, n in ONE_LOOK.items()])); ru = unit(z['f'][rest].astype(np.float32)); many = lambda x, n: np.repeat(x, n, 0)
    A = np.concatenate([du, ru, many(U, 7), many(mu, 5)]); T = np.concatenate([teacher(du, dv), teacher(ru), many(teacher(U, V), 3), many(Z, 4), many(teacher(mu, mv), 5)])

    scale = round(float(1 / A.std()), 5); A, T = torch.tensor(A * scale).float(), torch.tensor(T).float()
    torch.manual_seed(0); net = nn.Sequential(nn.Linear(1024, HIDDEN), nn.ReLU(), nn.Linear(HIDDEN, 4)); net[2].bias.data = T.mean(0).clone(); o = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-4); s = torch.optim.lr_scheduler.OneCycleLR(o, 3e-3, total_steps=8 * (len(A) // 256 + 1))
    for _ in range(8):
        for j in torch.randperm(len(A)).split(256):
            loss = nn.functional.mse_loss(net(A[j]), T[j]); o.zero_grad(); loss.backward(); o.step(); s.step()
    print(f'{len(J)} photos judged; the small reader differs from the large one by {float((net(A) - T).abs().mean()):.3f} (logarithm)')
    (hq, hs, _), (kq, ks, _) = eight_bits(net[0].weight.data.numpy()), eight_bits(net[2].weight.data.numpy()); data = os.path.join(ROOT, 'app/public/data/')
    json.dump(dict(inputs=1024, hidden=HIDDEN, scale=scale, floor=FLOOR), open(data + 'size.json', 'w'))
    with open(data + 'size.bin', 'wb') as out:
        for x in (hs, net[0].bias.data.numpy(), ks, net[2].bias.data.numpy()):
            out.write(np.asarray(x, '<f4').tobytes())
        out.write(hq.tobytes()); out.write(kq.tobytes())


if __name__ == '__main__':
    main(sys.argv[1])

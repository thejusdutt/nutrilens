"""Run the app's two vision models over every photo, prepared exactly as the app does.

Same resizing as packages/image-preprocess (no antialiasing, on purpose: that is
what the browser computes), one photo per run because the int8 model's quantisation
depends on the batch. Checked against the JavaScript: cosine 0.9994 or better.

Usage: python features.py <workdir> [--everyday]      writes <workdir>/feats/<worker>.npz
"""
import glob, io, json, os, random, sys, time
os.environ['OMP_NUM_THREADS'] = '1'
from multiprocessing import Process
import numpy as np
import onnxruntime as ort
import pyarrow.parquet as pq
from PIL import Image, ImageOps

MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../app/public/models')
WORKERS = 4


def fit(im, side=1280):
    im = ImageOps.exif_transpose(im).convert('RGB')
    s = side / max(im.size)
    return np.asarray(im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)).astype(np.float32)


def axis(n, d, taps):
    p = (np.arange(d) + .5) * n / d - .5
    if taps == 2:
        p = np.clip(p, 0, n - 1); i = np.floor(p).astype(int); f = (p - i).astype(np.float32)
        return np.stack([i, np.minimum(i + 1, n - 1)]), np.stack([1 - f, f])
    i = np.floor(p).astype(int); f = p - i; a = -.5

    def cubic(t):
        t = np.abs(t)
        return np.where(t <= 1, (a + 2) * t**3 - (a + 3) * t**2 + 1, np.where(t < 2, a * t**3 - 5 * a * t**2 + 8 * a * t - 4 * a, 0))
    w = np.stack([cubic(f - (k - 1)) for k in range(4)])
    return np.stack([np.clip(i + k - 1, 0, n - 1) for k in range(4)]), (w / w.sum(0)).astype(np.float32)


def resize(x, w, h, taps):
    ix, wx = axis(x.shape[1], w, taps); iy, wy = axis(x.shape[0], h, taps)
    y = sum(x[iy[k]] * wy[k][:, None, None] for k in range(taps))
    return np.clip(np.rint(sum(y[:, ix[k]] * wx[k][None, :, None] for k in range(taps))), 0, 255)


def prepare(x):
    h, w = x.shape[:2]; s = 256 / min(h, w)
    a = resize(x, int(np.floor(w * s + .5)), int(np.floor(h * s + .5)), 2)
    y0, x0 = (a.shape[0] - 256) // 2, (a.shape[1] - 256) // 2
    a = a[y0:y0 + 256, x0:x0 + 256] / 255
    b = (resize(x, 224, 224, 4) / 255 - [.485, .456, .406]) / [.229, .224, .225]
    return [v.transpose(2, 0, 1)[None].astype(np.float32) for v in (a, b)]


def session(path):
    o = ort.SessionOptions(); o.intra_op_num_threads = 1; o.inter_op_num_threads = 1
    return ort.InferenceSession(os.path.join(MODELS, path), o)


def work(k, todo, out):
    clip, swin = session('mobileclip-s2/onnx/vision_model_fp16.onnx'), session('swin-food101/onnx/model_int8.onnx')
    e, s, info = [], [], []; at = table = None; start = time.time()
    for n, (file, group, row, label, split) in enumerate(todo, 1):
        if at != (file, group):
            table = None if group is None else pq.ParquetFile(file).read_row_group(group, columns=['image']); at = (file, group)
        try:
            source = file if group is None else io.BytesIO(table.slice(row, 1).to_pylist()[0]['image']['bytes'])
            a, b = prepare(fit(Image.open(source)))
        except Exception as err:  # a handful of files are not images
            print('skip', file, row, err); continue
        v = clip.run(None, {'pixel_values': a})[0][0]
        e.append((v / np.linalg.norm(v)).astype(np.float32)); s.append(swin.run(None, {'pixel_values': b})[0][0].astype(np.float32))
        info.append(f'{label}\t{split}\t{os.path.basename(file)}:{group}:{row}')
        if n % 200 == 0 or n == len(todo):
            np.savez(os.path.join(out, f'{k}.npz'), e=np.array(e), s=np.array(s), i=np.array(info))
            print(k, n, len(todo), round(time.time() - start), flush=True)


def plan(workdir):
    by = {}
    for file in sorted(glob.glob(os.path.join(workdir, 'ds/*.parquet'))):
        p = pq.ParquetFile(file); col = 'cat' if 'advancedcv' in file else 'label'
        feature = json.loads((p.schema_arrow.metadata or {}).get(b'huggingface', b'{}')).get('info', {}).get('features', {}).get(col, {})
        names = feature.get('names') if isinstance(feature, dict) else None
        source = os.path.basename(file).split('_')[0]; split = 'test' if '_test-' in file else 'train'
        for g in range(p.num_row_groups):
            for i, v in enumerate(p.read_row_group(g, columns=[col])[col].to_pylist()):
                label = names[v] if names else v
                by.setdefault((source, label, split), []).append((file, g, i, f'{source}/{label}', split))
    todo = []
    for (source, _, split), rows in by.items():
        random.shuffle(rows)
        todo += rows[:{'advancedcv': 99, 'ethz': 40}.get(source, 100 if split == 'train' else 25)]
    groups = {}
    for t in todo:
        groups.setdefault(t[:2], []).append(t)
    keys = list(groups); random.shuffle(keys); shares = [[] for _ in range(WORKERS)]
    for key in keys:
        min(shares, key=len).extend(groups[key])
    return shares


def plan_everyday(workdir):
    """Fruit, eggs, coffee and the like, which the dish collections lack: only photos of one food."""
    by = {}
    add = lambda label, item: by.setdefault(label, []).append(item)
    for file in sorted(glob.glob(os.path.join(workdir, 'ds2/raw-food*.parquet'))):
        p = pq.ParquetFile(file)
        for g in range(p.num_row_groups):
            for i, v in enumerate(p.read_row_group(g, columns=['label'])['label'].to_pylist()):
                add(f'everyday/raw_{v}', (file, g, i))
    names = {int(k): v.strip() for k, v in json.load(open(os.path.join(workdir, 'ds2/id2label.json'))).items()}
    for file in sorted(glob.glob(os.path.join(workdir, 'ds2/FoodSeg103*.parquet'))):
        p = pq.ParquetFile(file)
        for g in range(p.num_row_groups):
            for i, r in enumerate(p.read_row_group(g, columns=['label', 'classes_on_image']).to_pylist()):
                if len(r['classes_on_image']) > 4:
                    continue
                area = np.bincount(np.asarray(Image.open(io.BytesIO(r['label']['bytes']))).ravel(), minlength=104)[1:]
                if area.sum() and area.max() > .8 * area.sum():
                    add(f'everyday/seg_{names[int(area.argmax()) + 1]}', (file, g, i))
    for file in sorted(glob.glob(os.path.join(workdir, 'ds2/fast_food*'))):
        add(f"everyday/fast_{os.path.basename(file).split('__')[2]}", (file, None, 0))
    plates = json.load(open(os.path.join(workdir, 'n5k/meta.json')))
    for dish, m in plates.items():
        name, grams = max(m['ingr'], key=lambda x: x[1])
        if m['split'] == 'train' and grams > .75 * m['mass']:
            add(f'everyday/n5k_{name}', (os.path.join(workdir, 'n5k', dish + '.png'), None, 0))
    classes = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../data/dish-classes.json')))
    todo = []
    for label, rows in by.items():
        if label.split('/')[1].lower().replace(' ', '_') not in classes:
            continue
        random.shuffle(rows); rows = rows[:90]
        todo += [(*r, label, 'test' if i < len(rows) * .2 else 'train') for i, r in enumerate(rows)]
    todo.sort(key=lambda t: (t[0], t[1] or 0)); print(len(todo), 'everyday photos', flush=True)
    return [todo[k::WORKERS] for k in range(WORKERS)]


if __name__ == '__main__':
    random.seed(1); out = os.path.join(sys.argv[1], 'feats'); os.makedirs(out, exist_ok=True)
    everyday = '--everyday' in sys.argv
    shares = plan_everyday(sys.argv[1]) if everyday else plan(sys.argv[1])
    procs = [Process(target=work, args=(f'e{k}' if everyday else k, share, out)) for k, share in enumerate(shares)]
    for p in procs: p.start()
    for p in procs: p.join()

"""Cut every training photo the way the app does, and run the frozen half of the camera once.

Fine-tuning the whole model would take days on a laptop. The first eight blocks of its
third stage and everything before them already see well, so their output is computed
once and stored (64 KB a view, 8 bits a channel), and train.py learns the rest.

Views: the centre square the app uses, and for training photos a random crop, often
mirrored and a little lighter or darker. "crop" views are close-ups like the ones the
app takes of side bowls, with what the earlier, larger model saw in them.

Usage: python prepare.py <workdir> [--only daily|indian]     after fetch.py and features.py (twice: plain, --everyday; then --more)
"""
import glob, io, os, random, sys, time
os.environ['OMP_NUM_THREADS'] = '1'
from multiprocessing import Process
import numpy as np
import onnx
import onnxruntime as ort
import pyarrow.parquet as pq
from PIL import Image
import features as F

W = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = os.path.join(W, 'views'); WORKERS = 4
TAP = '/model/network.4/network.4.8/'  # everything from this block on is trained


def cut():
    """The small model with one more output: what enters the block at TAP."""
    m = onnx.load(os.path.join(W, 's0/vision_model.onnx')); node = next(n for n in m.graph.node if n.name.startswith(TAP))
    m.graph.output.append(onnx.helper.make_tensor_value_info(node.input[0], onnx.TensorProto.FLOAT, None)); onnx.save(m, os.path.join(W, 's0/tap.onnx'))


def find(name):
    return next(p for d in ('ds', 'ds2', 'n5k') if os.path.exists(p := os.path.join(W, d, name)))


def square(x):
    h, w = x.shape[:2]; s = 256 / min(h, w); a = F.resize(x, int(np.floor(w * s + .5)), int(np.floor(h * s + .5)), 2)
    y, z = (a.shape[0] - 256) // 2, (a.shape[1] - 256) // 2
    return a[y:y + 256, z:z + 256]


def window(rng, h, w, least, most, stretch):
    side = np.sqrt(rng.uniform(least, most)); q = np.exp(rng.uniform(-stretch, stretch)); a, b = side
    cw, ch = int(min(w, a * q)), int(min(h, b / q)); return rng.integers(0, w - cw + 1), rng.integers(0, h - ch + 1), cw, ch


def daily():
    return [('daily', f, None, 0, os.path.basename(f), 2) for f in sorted(glob.glob(os.path.join(W, 'daily/*.jpg')))]


def indian():
    """Two sets of Indian dishes: `a` without labels, `b` with fifteen."""
    J = []
    for f in sorted(glob.glob(os.path.join(W, 'ind/*/*.parquet'))):
        p = pq.ParquetFile(f); at = '/'.join(f.split('/')[-2:]); named = 'label' in p.schema_arrow.names
        for g in range(p.num_row_groups):
            names = p.read_row_group(g, columns=['label']).column('label').to_pylist() if named else [''] * p.metadata.row_group(g).num_rows
            J += [('indian', f, g, k, f'{at}:{g}:{k}:{n}', 2) for k, n in enumerate(names)]
    return J


def jobs():
    """(kind, file, row group, row, label, views) for every photo."""
    J = daily() + indian()
    dishes = [i.split('\t') for f in sorted(glob.glob(os.path.join(W, 'feats/*.npz'))) for i in np.load(f)['i']]
    for l, split, at in dishes:
        b, g, k = at.rsplit(':', 2); J.append(('dish', find(b), None if g == 'None' else int(g), int(k), '\t'.join((l, split, at)), 1 if split == 'test' else 2))
    split = {r['dish_id']: r['split'] for r in pq.read_table(os.path.join(W, 'cl/dishes.parquet')).to_pylist()}
    for f in sorted(glob.glob(os.path.join(W, 'cl/imgs/*.parquet'))):
        p = pq.ParquetFile(f); side = 'side_' in f; seen = set()
        for g in range(p.num_row_groups):
            for k, r in enumerate(p.read_row_group(g, columns=['dish_id'] + ['camera'] * side).to_pylist()):
                key = (r['dish_id'], r.get('camera'))
                if side and key in seen:
                    continue  # one frame from each of the four cameras
                seen.add(key); J.append(('side' if side else 'overhead', f, g, k, r['dish_id'], 2 if split[r['dish_id']] == 'train' and not side else 1))
    for f in sorted(glob.glob(os.path.join(W, 'cl/flavoria_t*-00000.parquet'))):
        p = pq.ParquetFile(f)
        J += [('flavoria', f, g, k, r['dish_id'], 2) for g in range(p.num_row_groups) for k, r in enumerate(p.read_row_group(g, columns=['dish_id']).to_pylist())]
    # The sets of several foods in this one carry weights that do not look right; single phone photos do.
    J += [('fpb', f, None, 0, f, 1) for f in sorted(glob.glob(os.path.join(W, 'fpb/*.jpg'))) if '_IMG' in f and len(open(f[:-4] + '.txt').read().strip().split('\n')) == 1]
    for f in sorted(glob.glob(os.path.join(W, 'fr/*.parquet'))):
        p = pq.ParquetFile(f); part = 'val' if 'validation' in f else 'train'
        J += [('fr', f, g, k, f"{part}:{r['image_id']}:{r['name_label'].replace('|', ' ')}", 1 if part == 'val' else 2) for g in range(p.num_row_groups) for k, r in enumerate(p.read_row_group(g, columns=['image_id', 'name_label']).to_pylist())]
    random.seed(4); share = {'SohlHealth': .5, 'lowyisan': .25, 'TuyenTrungLe': .15, 'advancedcv': .2, 'ethz': .07, 'everyday': .2}
    J += [('crop', *j[1:5], 1) for j in J if j[0] == 'dish' and j[2] is not None and j[5] == 2 and random.random() < share.get(j[4].split('/')[0], 0)]
    return J


def work(k, J, name=''):
    o = ort.SessionOptions(); o.intra_op_num_threads = 1; o.inter_op_num_threads = 1
    small = ort.InferenceSession(os.path.join(W, 's0/tap.onnx'), o); large = F.session('mobileclip-s2/onnx/vision_model.onnx') if any(j[0] == 'crop' for j in J) else None
    rng = np.random.default_rng(100 + k); tap = open(os.path.join(OUT, f'{name}{k}.tap'), 'wb'); scale, info, old = [], [], []; at = table = None; start = time.time()
    for n, (kind, f, g, row, label, views) in enumerate(J, 1):
        if at != (f, g):
            table = None if g is None else pq.ParquetFile(f).read_row_group(g, columns=['image']); at = (f, g)
        try:
            im = Image.open(f if g is None else io.BytesIO(table.slice(row, 1).to_pylist()[0]['image']['bytes']))
            if kind == 'fpb':  # a tray far away in a lab: come as close as a person would
                _, cx, cy, bw, bh, _ = [float(v) for v in open(f[:-4] + '.txt').read().split()]; w, h = im.size
                side = min(max(bw * w, bh * h) * float(rng.uniform(1.5, 2.4)), w, h); x0, y0 = min(max(0, cx * w - side / 2), w - side), min(max(0, cy * h - side / 2), h - side); im = im.crop((x0, y0, x0 + side, y0 + side))
            x = F.fit(im, 1280 if kind == 'dish' else 1024 if kind == 'crop' else 768)
        except Exception as err:
            print('skip', f, row, err); continue
        h, w = x.shape[:2]
        for v in range(views):
            if kind == 'crop':
                cx, cy, cw, ch = window(rng, h, w, np.array([w * h, w * h]) * .07, np.array([w * h, w * h]) * .4, .3); a = square(x[cy:cy + ch, cx:cx + cw])
            elif v == 0:
                a = square(x)
            else:
                m = min(h, w)**2; cx, cy, cw, ch = window(rng, h, w, np.array([m, m]) * (.3 if kind == 'dish' else .45), np.array([m, m]), .2)
                a = np.asarray(Image.fromarray(x[cy:cy + ch, cx:cx + cw].astype(np.uint8)).resize((256, 256), Image.BILINEAR)).astype(np.float32)
                a = np.clip((a[:, ::-1] if rng.random() < .5 else a) * rng.uniform(.8, 1.2) + rng.uniform(-12, 12), 0, 255)
            a = (a / 255).transpose(2, 0, 1)[None].astype(np.float32); t = small.run(None, {'pixel_values': a})[1][0]
            m = np.abs(t).max((1, 2)) / 127 + 1e-9; tap.write(np.rint(t / m[:, None, None]).astype(np.int8).tobytes()); scale.append(m.astype(np.float16)); info.append(f'{kind}|{v}|{label}')
            b = large.run(None, {'pixel_values': a})[0][0] if kind == 'crop' else np.zeros(512); old.append((b / max(np.linalg.norm(b), 1e-9)).astype(np.float16))
        if n % 1000 == 0 or n == len(J):
            tap.flush(); np.savez(os.path.join(OUT, f'{name}{k}.npz'), s=np.array(scale), i=np.array(info), t=np.array(old)); print(k, n, len(J), round(time.time() - start), flush=True)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); cut(); only = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else ''; J = {'daily': daily, 'indian': indian, '': jobs}[only](); print(len(J), 'photos', sum(j[5] for j in J), 'views', flush=True)
    shares = [[] for _ in range(WORKERS)]
    for i in range(0, len(J), 400):
        min(shares, key=len).extend(J[i:i + 400])
    procs = [Process(target=work, args=(k, s, only)) for k, s in enumerate(shares)]
    for p in procs: p.start()
    for p in procs: p.join()

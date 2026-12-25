"""Download the food photos the camera is trained on (about 28 GB).

Food500Cap (from ISIA Food-500), a Vietnamese, an Indian and a Malaysian set, and
the Food-101 validation split, then everyday foods: a raw-food set (MIT),
FoodSeg103 (Apache 2.0) and a fast-food set, all public on Hugging Face, and plates
from Nutrition5k (Google Research, CC BY 4.0). Only a small matrix of
weights learned from them ships; no photo does. The dish
sets other than the Indian one (CC BY 4.0) state no licence: check them before using the weights commercially.

For everyday plates: the Food Recognition Benchmark 2022 (photos from a food diary, every
item named; the copy used states no licence), a cleaned Nutrition5k with FlavoriaFoodWeight1700
(weighed plates, CC BY 4.0), and the Food Portion Benchmark (phone photos of weighed
portions, CC BY-NC 4.0: **non-commercial**).

Usage: python fetch.py <workdir>
"""
import json, os, random, sys, requests
from concurrent.futures import ThreadPoolExecutor

HF = 'https://huggingface.co'
OUT = os.path.join(sys.argv[1], 'ds')
SETS = ['advancedcv/Food500Cap', 'TuyenTrungLe/vietnamese_food_images',
        'SohlHealth/enhanced-indian-food-classification', 'lowyisan/malaysian_food_images']


def files(ds):
    tree = requests.get(f'{HF}/api/datasets/{ds}/tree/main?recursive=true', timeout=60).json()
    return [f['path'] for f in tree if f['path'].endswith('.parquet')]


def get(job):
    ds, path = job
    out = os.path.join(OUT, f"{ds.replace('/', '_')}_{os.path.basename(path)}")
    if os.path.exists(out):
        return
    with requests.get(f'{HF}/datasets/{ds}/resolve/main/{path}', stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(out + '.part', 'wb') as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
    os.rename(out + '.part', out)


os.makedirs(OUT, exist_ok=True)
jobs = [(ds, p) for ds in SETS for p in files(ds)]
jobs += [('ethz/food101', p) for p in files('ethz/food101') if 'validation' in p]
with ThreadPoolExecutor(6) as pool:
    list(pool.map(get, jobs))

# --- Indian food, for `prepare.py`: `a` has no labels (no licence stated), `b` fifteen (CC0) ---
for name, ds in dict(a='Dashyash/indian_cuisine_dataset', b='bharat-raghunathan/indian-foods-dataset').items():
    folder = os.path.join(sys.argv[1], 'ind', name); os.makedirs(folder, exist_ok=True)
    for path in files(ds):
        out = os.path.join(folder, os.path.basename(path))
        if not os.path.exists(out):
            r = requests.get(f'{HF}/datasets/{ds}/resolve/main/{path}', timeout=600); r.raise_for_status(); open(out, 'wb').write(r.content)

# --- everyday foods, for `features.py --everyday` ---------------------------------
OUT2, PLATES = os.path.join(sys.argv[1], 'ds2'), os.path.join(sys.argv[1], 'n5k')
os.makedirs(OUT2, exist_ok=True); os.makedirs(PLATES, exist_ok=True)


def tree(ds):
    out, url = [], f'{HF}/api/datasets/{ds}/tree/main?recursive=true&limit=1000'
    while url:
        r = requests.get(url, timeout=60); out += [f['path'] for f in r.json() if f['type'] == 'file']
        url = r.links.get('next', {}).get('url')
    return out


def save(url, path):
    if not os.path.exists(path):
        r = requests.get(url, timeout=300)
        if r.ok:
            open(path, 'wb').write(r.content)


def everyday():
    for ds in ('ibrahimdaud/raw-food-recognition', 'EduardoPacheco/FoodSeg103'):
        for p in tree(ds):
            if p.endswith('.parquet'):
                yield ds, p, f"{ds.split('/')[1]}__{p.replace('/', '__')}"
    yield 'EduardoPacheco/FoodSeg103', 'id2label.json', 'id2label.json'
    ds, seen = 'andrewsunanda/fast_food_image_classification', {}
    for p in tree(ds):
        k = tuple(p.split('/')[:2])
        if len(k) == 2 and k[1] in ('Baked Potato', 'Taquito', 'Sandwich', 'Crispy Chicken') and seen.get(k, 0) < 80:
            seen[k] = seen.get(k, 0) + 1
            yield ds, p, f"{ds.split('/')[1]}__{p.replace('/', '__')}"


with ThreadPoolExecutor(12) as pool:
    list(pool.map(lambda j: save(f'{HF}/datasets/{j[0]}/resolve/main/{requests.utils.quote(j[1])}', os.path.join(OUT2, j[2])), everyday()))

# Nutrition5k: 900 training plates, and 300 test plates for eval/weighed-plates.mjs.
BASE = 'https://storage.googleapis.com/nutrition5k_dataset/nutrition5k_dataset/'
text = lambda p: requests.get(BASE + p, timeout=120).text
meta = {}
for cafe in (1, 2):
    for line in text(f'metadata/dish_metadata_cafe{cafe}.csv').split('\n'):
        c = line.split(',')
        if len(c) > 6:
            meta[c[0]] = dict(kcal=float(c[1]), mass=float(c[2]), fat=float(c[3]), carb=float(c[4]), protein=float(c[5]),
                              ingr=[[c[i + 1], float(c[i + 2])] for i in range(6, len(c) - 6, 7)])
random.seed(3); chosen = {}
for split, n in (('test', 300), ('train', 900)):
    ids = text(f'dish_ids/splits/depth_{split}_ids.txt').split(); random.shuffle(ids)
    chosen.update({i: {**meta[i], 'split': split} for i in [i for i in ids if i in meta and meta[i]['mass'] > 50][:n]})
with ThreadPoolExecutor(12) as pool:
    list(pool.map(lambda i: save(f'{BASE}imagery/realsense_overhead/{i}/rgb.png', os.path.join(PLATES, i + '.png')), chosen))
json.dump({i: m for i, m in chosen.items() if os.path.exists(os.path.join(PLATES, i + '.png'))}, open(os.path.join(PLATES, 'meta.json'), 'w'))

# --- everyday plates, for `prepare.py` ------------------------------------------------
from urllib.parse import quote
W = sys.argv[1]
for d in ('fr', 'cl/imgs', 'fpb', 's0'):
    os.makedirs(os.path.join(W, d), exist_ok=True)
FR, CL, FPB = 'zhiyingzou0202/food_recognition_2022_processed', 'shalev396/calorie-lens-data', 'issai/Food_Portion_Benchmark'
raw = lambda ds, p: f'{HF}/datasets/{ds}/resolve/main/{quote(p)}'
jobs = [(raw(FR, p), f'fr/{os.path.basename(p)}') for p in tree(FR) if p.endswith('.parquet') and '/test' not in p]
for p in tree(CL):
    if p.startswith(('overhead/', 'side/')):
        jobs.append((raw(CL, p), f"cl/imgs/{p.replace('/', '_')}"))
    elif p.endswith('.parquet') or p == 'ingredients.csv':
        jobs.append((raw(CL, p), f"cl/{p.replace('/', '_')}"))
photos = [p for p in tree(FPB) if '/images/' in p and '/test/' not in p]
random.seed(1); random.shuffle(photos)
for p in [p for p in photos if '/val/' in p] + [p for p in photos if '/train/' in p][:4600]:
    name = f"fpb/{p.split('/')[2]}__{os.path.basename(p)[:-4]}"
    jobs += [(raw(FPB, p), name + '.jpg'), (raw(FPB, p.replace('/images/', '/labels/')[:-4] + '.txt'), name + '.txt')]
jobs.append((f'{HF}/apple/MobileCLIP-S0/resolve/main/mobileclip_s0.pt', 's0/s0.pt'))
jobs.append((f'{HF}/Xenova/mobileclip_s0/resolve/main/onnx/vision_model.onnx', 's0/vision_model.onnx'))
with ThreadPoolExecutor(8) as pool:
    list(pool.map(lambda j: save(j[0], os.path.join(W, j[1])), jobs))

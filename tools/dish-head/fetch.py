"""Download the labelled food photos the dish head is trained on (about 12 GB).

Food500Cap (from ISIA Food-500), a Vietnamese, an Indian and a Malaysian set, and
the Food-101 validation split, all public on Hugging Face. Only a small matrix of
weights learned from them ships; no photo does. Several of these datasets state no
licence: check them before using the weights commercially.

Usage: python fetch.py <workdir>
"""
import os, sys, requests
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

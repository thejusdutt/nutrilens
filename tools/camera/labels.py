"""What is known about every prepared view: the dish, the plain foods on it, its weight and calories."""
import glob, json, os, re
import numpy as np
import pyarrow.parquet as pq

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '../..')
FOODS = [l.split('|') for l in open(os.path.join(HERE, 'foods.txt'), encoding='utf-8').read().split('\n') if l and l[0] != '#']
NAMES = [f[0] for f in FOODS]; BY_LABEL = {c: i for i, f in enumerate(FOODS) for c in f[3].split()}
# "category | subcategory" of the nutritionists → which plate foods it can mean
DAILY = {k: [NAMES.index(x) for x in v.split(', ')] for k, v in (l.split(' = ') for l in open(os.path.join(HERE, 'daily.txt'), encoding='utf-8').read().split('\n') if l and l[0] != '#')}
# food → the number of its kind: foods that are each other's alternative share one
KIND = {}
for k, l in enumerate(x for x in open(os.path.join(HERE, 'kinds.txt'), encoding='utf-8').read().split('\n') if x and x[0] != '#'):
    KIND.update((NAMES.index(x), k) for x in l.split(', '))
KIND = [KIND.get(i, 1000 + i) for i in range(len(NAMES))]
# photo → what one careful look found there: (plate food, grams, surely that food)
SEEN = {k: [(NAMES.index(m[2]), int(m[3]), not m[1]) for m in (re.fullmatch(r'(~?)(.+) (\d+)', x) for x in v.split(', '))] for k, v in (l.split(' = ') for l in open(os.path.join(HERE, 'daily-seen.txt'), encoding='utf-8').read().split('\n') if l and l[0] != '#')}
# Too alike to say one is absent when the other is there.
TWINS = [('Cooked carrots', 'Carrot'), ('Chicken breast', 'Chicken leg'), ('White rice', 'Brown rice'), ('Green salad', 'Mixed salad', 'Spinach'), ('Boiled potatoes', 'Baked potato'),
         ('Pizza', 'Pizza with ham', 'Pizza with vegetables'), ('White bread', 'Wholemeal bread', 'Sourdough bread', 'Toast'), ('Scrambled eggs', 'Omelette'), ('Bell pepper', 'Cooked peppers'),
         ('Tomato', 'Cooked tomato'), ('Black olives', 'Green olives'), ('Hard cheese', 'Cheddar'), ('Beef', 'Pork', 'Minced beef'), ('White fish', 'Fried fish'), ('Mixed vegetables', 'Broccoli', 'Cauliflower', 'Cooked carrots')]


def dish_split(workdir):
    """photo → (food, part, what the larger model saw): one split for every script here.

    Test photos, and near copies of them, are in no training set."""
    classes = json.load(open(os.path.join(ROOT, 'tools/data/dish-classes.json')))
    z = [np.load(f) for f in sorted(glob.glob(os.path.join(workdir, 'feats/*.npz')))]
    e = np.concatenate([a['e'] for a in z]); info = np.array([i for a in z for i in a['i']]); p = [i.split('\t') for i in info]
    food = np.array([classes.get(i[0].split('/', 1)[1].lower().replace(' ', '_')) or '' for i in p]); ok = food != ''
    source, split = np.array([i[0].split('/')[0] for i in p])[ok], np.array([i[1] for i in p])[ok]; e, food, info = e[ok], food[ok], info[ok]
    r = np.random.default_rng(5).random(len(food)); more = split == 'more'
    test = np.where(source == 'ethz', r < .4, split == 'test') & ~more; val = ~test & ~more & (r > .9)
    copy = np.concatenate([(e[i:i + 4096] @ e[test].T).max(1) > .985 for i in range(0, len(e), 4096)])
    part = np.where(test, 'test', np.where(copy, 'copy', np.where(val, 'val', 'train')))
    return {i: (f, s, x) for i, f, s, x in zip(info, food, part, e)}


def held_out():
    """What eval/daily-photos.mjs is scored on: its photos, the ones the same person took just
    before and after, and everything from the people who are only in its sealed half."""
    photos, people = set(), {'photos': set(), 'sealed': set()}
    for key, photo in json.load(open(os.path.join(ROOT, 'eval/daily-photos.json'))).items():
        person, n = os.path.basename(photo)[:-4].rsplit('_', 1); photos |= {f'{person}_{int(n) + k:04d}.jpg' for k in range(-3, 4)}; people[key.split('/')[0]].add(person)
    return photos, people['sealed'] - people['photos']


def describe(workdir, info):
    """Labels for the views of prepare.py, in their order. NaN and -1: not known.

    `any`: for the photos of daily life, which of DAILY's groups of foods is on them."""
    ds = dish_split(workdir); foods = sorted({f for f, s, _ in ds.values() if s == 'train'}); index = {f: i for i, f in enumerate(foods)}
    read = lambda f: pq.read_table(os.path.join(workdir, 'cl', f)).to_pylist()
    plates = {r['dish_id']: r for r in read('dishes.parquet')}; trays = {r['dish_id']: r for r in read('flavoria_sessions.parquet')}; items = {}
    for r in read('items.parquet'):
        items.setdefault(r['dish_id'], []).append((r['name'], r['grams']))
    looks = dict(l.split(' = ') for l in open(os.path.join(HERE, 'ingredients.txt')).read().split('\n') if ' = ' in l); at = {n: i for i, n in enumerate(NAMES)}
    twins = [[at[x] for x in t] for t in TWINS]; n = len(info)
    path = os.path.join(workdir, 'daily/labels.json'); notes = json.load(open(path)) if os.path.exists(path) else {}; away, strangers = held_out(); macros = json.load(open(os.path.join(HERE, 'macros.json')))
    L = dict(foods=foods, kind=np.array([i.split('|')[0] for i in info]), view=np.array([int(i.split('|')[1]) for i in info]), part=np.array([''] * n, dtype='<U8'),
             dish=np.full(n, -1), plate=np.full((n, len(NAMES)), -1, np.int8), mass=np.full((n, 5), np.nan, np.float32), any=np.full((n, len(DAILY)), -1, np.int8), old=np.zeros((n, 512), np.float32))
    for m, i in enumerate(info):
        kind, view, l = i.split('|', 2)
        if kind in ('dish', 'crop'):
            food, part, seen = ds.get(l, ('', 'none', None)); L['part'][m] = part if kind == 'dish' or part in ('train', 'val') else 'none'
            if kind == 'dish':
                L['dish'][m] = index.get(food, -1)
                if view == '0' and seen is not None:
                    L['old'][m] = seen
        elif kind == 'fr':
            L['part'][m], _, names = l.split(':', 2); there = {BY_LABEL[c.strip()] for c in names.split(';') if c.strip() in BY_LABEL}
            if there:
                L['plate'][m] = 0; L['plate'][m, list(there)] = 1
        elif kind in ('side', 'overhead'):
            d = plates[l]; L['mass'][m] = [d['mass'], d['kcal'], d['protein'], d['carb'], d['fat']]; L['part'][m] = {'validation': 'val'}.get(d['split'], d['split']); p = np.zeros(len(NAMES), np.int8)
            for name, g in items.get(l, []):
                if name in looks:
                    k = at[looks[name]]; p[k] = 1 if g >= 8 or p[k] == 1 else -1  # a gram of parsley cannot be seen
            for t in twins:
                if (p[t] == 1).any():
                    p[[x for x in t if p[x] == 0]] = -1
            if (p == 1).any():
                L['plate'][m] = p
        elif kind == 'daily':
            said = {f'{c} | {s}' for who in notes.get(l, {}).values() for c, s, _ in who}; L['part'][m] = 'test' if l.rsplit('_', 1)[0] in strangers and said else 'none' if l in away or not said else 'val' if sum(map(ord, l)) % 10 == 0 else 'train'
            L['any'][m] = [k in said for k in DAILY]; p = np.zeros(len(NAMES), np.int8)
            if any(k.startswith('Beverages') or 'Milk' in k for k in said):
                p[at['Hot chocolate']] = -1
            if any('Meat' in k for k in said):
                p[at['Meatloaf']] = -1
            for k, foods in DAILY.items():
                if k in said:
                    p[foods] = -1  # one of them, no saying which
            for k, foods in DAILY.items():
                if k in said and len(foods) == 1:
                    p[foods] = 1
            if l in SEEN:  # everything on it is written down; only an alternative of it may be there too
                L['any'][m] = -1; near = {KIND[k] for k, _, _ in SEEN[l]}; p = np.array([-1 if k in near else 0 for k in KIND], np.int8)
                for k, _, sure in SEEN[l]:
                    p[k] = 1 if sure else -1
            L['plate'][m] = p
            if l in SEEN:
                L['mass'][m] = [sum(g for _, g, _ in SEEN[l]), *np.sum([np.array(macros[NAMES[k]]) * g / 100 for k, g, _ in SEEN[l]], 0)]
        elif kind == 'flavoria':
            L['mass'][m, 0] = trays[l]['mass']; L['part'][m] = trays[l]['split']
        elif kind == 'fpb':  # whole foods are held out, not photos of them
            w = float(open(l[:-4] + '.txt').read().split()[5]); L['mass'][m, 0] = w if w > 5 else np.nan
            name = re.sub(r'.*__|_(small|big|average).*|_RGB.*', '', os.path.basename(l), flags=re.I); L['part'][m] = 'test' if sum(map(ord, name)) % 4 == 0 else 'train'
    return L

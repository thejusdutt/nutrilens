"""Everything that reads the tuned camera: plain foods, calories, dish-or-plate, dish names.

They are trained one after the other on what the finished model sees, and what each is
worth is measured on photos no training saw. Writes app/public/data/plate.{json,bin} and,
through dishes.py, dishes.{json,bin}, plus eval/results/PLATE_HEAD.md.

Usage: python heads.py <workdir> [--every 6]     after train.py
  --every N   use one view in N, to try things out; writes nothing
"""
import json, os, subprocess, sys
import numpy as np
import torch
from labels import DAILY, NAMES, ROOT, describe
from train import Tail, Views, listed_loss, small

nn, F = torch.nn, torch.nn.functional
DATA = os.path.join(ROOT, 'app/public/data'); HIDDEN = 64
# Not tuned to any photo: halfway between two independent guesses, and at the point where
# naming one more food is as likely right as wrong.
PULL, MIN_PROB, MOST = .5, .3, 6


def look(workdir, every):
    """Features and embedding of every view, from the tuned model."""
    path = os.path.join(workdir, f'seen{every}.npz')
    if os.path.exists(path):
        z = np.load(path); return z['f'].astype(np.float32), z['e'].astype(np.float32), list(z['i']), z['old'].astype(np.float32)
    V = Views(workdir); rows = np.arange(0, len(V.info), every); t = Tail(small(workdir)); t.load_state_dict(torch.load(os.path.join(workdir, 'camera.pt'), weights_only=True)); t.eval(); f, e = [], []
    with torch.no_grad(), torch.autocast('cpu', torch.bfloat16):
        for a in range(0, len(rows), 256):
            x, y = t(V.get(rows[a:a + 256])); f.append(x.float().numpy().astype(np.float16)); e.append(F.normalize(y.float(), dim=1).numpy().astype(np.float16))
    f, e, info = np.concatenate(f), np.concatenate(e), [V.info[r] for r in rows]; np.savez(path, f=f, e=e, i=np.array(info), old=V.old[rows].astype(np.float16)); return f.astype(np.float32), e.astype(np.float32), info, V.old[rows]


def fit(net, rows, loss, epochs, lr=1e-3, decay=.02):
    opt = torch.optim.AdamW(net.parameters(), lr, weight_decay=decay); s = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs); rows = torch.tensor(rows)
    for _ in range(epochs):
        net.train()
        for b in torch.randperm(len(rows)).split(256):
            v = loss(net, rows[b]); opt.zero_grad(); v.backward(); opt.step()
        s.step()
    return net.eval()


def eight_bits(w):
    """Rows of int8 with a scale each, and what they come back as."""
    s = np.maximum(np.abs(w).max(1), 1e-9).astype(np.float32) / 127; q = np.rint(w / s[:, None]).astype(np.int8); return q, s, q * s[:, None]


logit = lambda p: np.log(np.clip(p, 1e-4, 1 - 1e-4) / (1 - np.clip(p, 1e-4, 1 - 1e-4)))


def main(workdir, every):
    torch.manual_seed(0); torch.set_num_threads(4); f, e, info, old = look(workdir, every); L = describe(workdir, info); kind, part, view = L['kind'], L['part'], L['view']
    scale = float(1 / f[::7].std()); X = torch.tensor(f * scale); lines = []; say = lambda s: (print(s, flush=True), lines.append(s))

    # --- plain foods ---
    Y, A = torch.tensor(L['plate']), torch.tensor(L['any']); listed = (L['plate'] == 1).any(1); told = listed | (L['any'] == 1).any(1); weight = torch.tensor(np.where(np.isin(kind, ['fr', 'daily']), 1., .3)).float()
    foods = nn.Sequential(nn.Dropout(.2), nn.Linear(X.shape[1], len(NAMES))); foods[1].weight.data *= 0; foods[1].bias.data[:] = -5
    fit(foods, np.where(told & (part == 'train'))[0], lambda n, j: (listed_loss(n(X[j]), Y[j].float(), A[j], 1.) * weight[j]).sum() / len(j), 14, 5e-4)
    fq, fs, fw = eight_bits(foods[1].weight.data.numpy()); fb = foods[1].bias.data.numpy().astype(np.float32); P = 1 / (1 + np.exp(-(X.numpy() @ fw.T + fb)))

    # --- calories (weight and macros are learned beside them: they steady the hidden layer) ---
    M = L['mass']; has = torch.tensor(~np.isnan(M)).float() * torch.tensor(np.where(kind == 'fpb', 2., 1.)).float()[:, None]; Z = torch.tensor(np.log(np.maximum(np.nan_to_num(M), 1))).float()
    mass = nn.Sequential(nn.Dropout(.2), nn.Linear(X.shape[1], HIDDEN), nn.ReLU(), nn.Dropout(.2), nn.Linear(HIDDEN, 5)); mass[4].bias.data = torch.tensor([5.3, 5.4, 2.5, 2.8, 2.2])
    fit(mass, np.where((part == 'train') & ~np.isnan(M[:, 0]))[0], lambda n, j: (F.smooth_l1_loss(n(X[j]), Z[j], reduction='none', beta=.3) * has[j]).sum() / has[j].sum(), 30)
    hq, hs, hw = eight_bits(mass[1].weight.data.numpy()); hb = mass[1].bias.data.numpy().astype(np.float32); kq, ks, kw = eight_bits(mass[4].weight.data.numpy()[1:2]); kb = mass[4].bias.data.numpy()[1:2].astype(np.float32)
    kcal = np.exp(np.maximum(X.numpy() @ hw.T + hb, 0) @ kw.T + kb)[:, 0]

    # --- dish names, by dishes.py, which reads what this leaves for it ---
    d = np.isin(kind, ['dish']); np.savez(os.path.join(workdir, 'dish-views.npz'), f=f[d].astype(np.float16), e=e[d].astype(np.float16), i=np.array(info)[d], part=part[d], view=view[d], scale=scale)
    other = ~d & (np.isin(part, ['val', 'test']) | (kind == 'mine')); other &= np.isin(kind, ['fr', 'daily', 'overhead', 'side', 'mine']); np.savez(os.path.join(workdir, 'other-views.npz'), f=f[other].astype(np.float16), e=e[other].astype(np.float16))
    subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dishes.py'), workdir] + ['--dry'] * (every > 1), check=True)
    sure = np.zeros(len(f)); z = np.load(os.path.join(workdir, 'dish-sure.npz')); sure[d] = z['dish']; sure[other] = z['other']

    # --- one dish with a name, or plain things on a plate? Photos neither was trained on decide. ---
    a = np.where(((kind == 'dish') & (part == 'val') | np.isin(kind, ['fr', 'daily']) & (part == 'val') & told) & (view == 0))[0]; y = (kind[a] != 'dish').astype(np.float32); r = np.random.default_rng(0).random(len(a)) < .6
    top = np.sort(P, 1)[:, ::-1]; signs = np.stack([logit(sure), logit(top[:, 0]), logit(top[:, 1]), np.log(P.sum(1) + .05)], 1).astype(np.float32); S_ = torch.tensor(signs)
    lean = nn.Linear(X.shape[1] + 4, 1); lean.weight.data *= 0; yt = torch.zeros(len(f)); yt[a] = torch.tensor(y); w = torch.where(yt == 1, .5 / y.mean(), .5 / (1 - y.mean()))
    fit(lean, a[r], lambda n, j: (F.binary_cross_entropy_with_logits(n(torch.cat([X[j], S_[j]], 1))[:, 0], yt[j], reduction='none') * w[j]).mean(), 30, 1e-3, .3)
    lw = lean.weight.data.numpy()[0]; eq, es, ew = eight_bits(lw[None, :-4]); eb = lean.bias.data.numpy().astype(np.float32); every_day = X.numpy() @ ew[0] + eb[0] + signs @ lw[-4:]

    # --- what it is worth ---
    v = np.where((kind == 'fr') & (part == 'val') & listed)[0]; t = L['plate'][v] == 1; g = P[v] > MIN_PROB; hit = (g & t).sum(); one = v[t.sum(1) == 1]
    say(f'| Plain foods in {len(v):,} photos of a food diary | {hit / g.sum():.0%} of those listed are there; {hit / t.sum():.0%} of those there are listed |')
    say(f'| Photos of a single food ({len(one):,}) | {(P[one].argmax(1) == L["plate"][one].argmax(1)).mean():.0%} named right, {np.mean([L["plate"][n].argmax() in np.argsort(-P[n])[:3] for n in one]):.0%} in the first three |')
    q = np.where((kind == 'daily') & (part == 'test') & (view == 0))[0]; g = (P[q] > MIN_PROB) | (P[q] == P[q].max(1, keepdims=True)); said = L['any'][q] == 1; member = np.zeros((len(DAILY), len(NAMES)), bool)
    for k, m in enumerate(DAILY.values()):
        member[k, m] = True
    say(f'| Photos of 22 people the camera never saw ({len(q):,}), against what nutritionists wrote | {(g & ((said @ member) > 0)).sum() / g.sum():.0%} of the foods listed are of a kind they saw; {(said & ((g @ member.T) > 0)).sum() / said.sum():.0%} of the kinds they saw are listed |')
    for k, what in (('overhead', 'Plates from above'), ('side', 'Plates from the side')):
        q = np.where((kind == k) & (part == 'test') & (view == 0))[0]; say(f'| {what}, weighed ({len(q):,}) | calories off by {np.abs(kcal[q] - M[q, 1]).mean() / M[q, 1].mean():.0%} |')
    h = a[~r]; say(f'| One dish or a plate of things ({len(h):,}) | {((every_day[h] > 0) == (yt[h].numpy() == 1)).mean():.0%} told right |')
    m = kind == 'mine'; np.savez(os.path.join(workdir, 'daily.npz'), P=P[m], kcal=kcal[m], lean=every_day[m], i=np.array(info)[m])
    if every > 1:
        return
    table = json.load(open(os.path.join(DATA, 'plate-foods.json')))
    json.dump(dict(inputs=X.shape[1], hidden=HIDDEN, scale=scale, minProb=MIN_PROB, most=MOST, pull=PULL, everyday=[round(float(x), 5) for x in lw[-4:]],
                   foods=[dict(id=c['id'], grams=c['grams'], kcal=c['kcal']) for c in table]), open(os.path.join(DATA, 'plate.json'), 'w'))
    with open(os.path.join(DATA, 'plate.bin'), 'wb') as out:
        for x in (fs, fb, hs, hb, ks, kb, es, eb):
            out.write(np.asarray(x, '<f4').tobytes())
        for x in (fq, hq, kq, eq):
            out.write(x.tobytes())
    open(os.path.join(ROOT, 'eval/results/PLATE_HEAD.md'), 'w').write("""# Can the camera find what is on a plate?

Written by `tools/camera/heads.py`, on photos kept out of training.

| | |
|---|---|
""" + '\n'.join(lines) + '\n')


if __name__ == '__main__':
    main(sys.argv[1], int(sys.argv[sys.argv.index('--every') + 1]) if '--every' in sys.argv else 1)

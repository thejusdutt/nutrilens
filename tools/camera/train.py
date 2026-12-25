"""Fine-tune the upper part of the small recognition model for food (about three hours on four cores).

One look has to answer four questions, so four teachers pull at once: the name of the dish
(82,000 photos), the plain foods on an everyday plate (41,700 photos of a food diary, and
plates taken apart on a scale), the weight and calories (plates weighed), and what the
larger model this one replaces saw, so that everything built on that one keeps working.

It learns the training photos by heart sooner than it learns food. So the second half
(`--again`) starts from the first, blends pairs of photos, and asks for the larger
model's whole opinion of each dish instead of the one name on the label.

The last part (`--pack`) goes on from there with every weight of these layers rounded, so
coarsely that three to four bits hold it, while it learns to answer well all the same:
export.py stores what comes out in a third of the space. It also sees the photos of Indian
dishes and those of many cuisines that were looked at one by one, which came later.

Usage: python train.py <workdir> [--epochs 8]          after prepare.py; writes <workdir>/camera.pt
       python train.py <workdir> --again [--epochs 5]
       python train.py <workdir> --pack [--epochs 4]       after heads.py: it needs to know which photos look like the test
  <workdir>/teacher/dishes.{json,bin}: the dish head of the larger model (repository, December 2026)
"""
import glob, json, math, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import timm
import torch
from timm.models.fastvit import checkpoint_filter_fn
from timm.utils.model import reparameterize_model
from labels import DAILY, NAMES, describe, set_apart

nn, F = torch.nn, torch.nn.functional
MIX = dict(dish=40000, fr=30000, daily=14000, crop=12000, side=9000, overhead=6000, flavoria=1100, fpb=700)  # views a round
PACK_MIX = dict(MIX, crop=6000, side=7000, overhead=5000, indian=9000, world=7000)
BATCH = 64
# How far apart the values are that a weight may take, as a share of the typical (root mean
# square) weight of its row: the large layers take the room, the small ones hold the answers.
LARGE, STEP, STEP_SMALL = 150000, .4, .03


def rounded(w, step=None):
    """A layer's weights as the packed file holds them; learning goes on as if they were not rounded."""
    s = (step or (STEP if w.numel() >= LARGE else STEP_SMALL)) * w.detach().flatten(1).pow(2).mean(1).sqrt().clamp(1e-9).view(-1, *[1] * (w.ndim - 1)); return w + (torch.round(w.detach() / s) * s - w.detach())


def packed(net):
    return {n: rounded(p) for n, p in net.named_parameters() if n.startswith('tail.') and p.ndim > 1 and p.numel() >= 2000}


MEMBER = torch.zeros(len(DAILY), len(NAMES))
for i, foods in enumerate(DAILY.values()):
    MEMBER[i, foods] = 1


def listed_loss(z, plate, any_, ease=.97):
    """How far the plate head's answers `z` are from what is known: each food that is or is
    not there, and for "some kind of bread", that at least one of the breads is."""
    each = F.binary_cross_entropy_with_logits(z, plate.clamp(0) * ease + (1 - ease) / 100, reduction='none') * (plate >= 0)
    none = -F.softplus(z) @ MEMBER.T  # log of the chance that none of a group is there
    return each.sum(1) - (torch.log(-torch.expm1(none.clamp(max=-1e-5)) + 1e-6) * (any_ == 1)).sum(1)


def small(workdir):
    m = timm.create_model('fastvit_mci0', num_classes=512)
    m.load_state_dict(checkpoint_filter_fn(torch.load(os.path.join(workdir, 's0/s0.pt'), map_location='cpu', weights_only=True), m)); m.eval()
    return reparameterize_model(m)


class Tail(nn.Module):
    """The part that learns: the last two blocks of stage three, stage four and the projection."""

    def __init__(self, m):
        super().__init__(); self.a = nn.Sequential(*list(m.stages[2].blocks)[8:]); self.b = m.stages[3]; self.c = m.final_conv; self.head = m.head

    def forward(self, x):
        x = self.c(self.b(self.a(x))); return x.mean((2, 3)), self.head(x)


class Camera(nn.Module):
    def __init__(self, workdir, dishes):
        super().__init__(); self.tail = Tail(small(workdir)); self.dish, self.plate = nn.Linear(1024, dishes), nn.Linear(1024, len(NAMES))
        self.mass = nn.Sequential(nn.Linear(1024, 256), nn.ReLU(), nn.Linear(256, 5)); self.drop = nn.Dropout(.3)
        self.dish.weight.data *= 0; self.plate.weight.data *= 0; self.plate.bias.data[:] = -5; self.mass[2].bias.data = torch.tensor([5.3, 5.4, 2.5, 2.8, 2.2])

    def forward(self, x):
        f, e = self.tail(x); d = self.drop(f * 4); return f, F.normalize(e, dim=1), self.dish(d), self.plate(d), self.mass(d)


class Views:
    def __init__(self, workdir):
        self.maps, self.scale, self.info, self.at, old = [], [], [], [], []
        for f in sorted(glob.glob(os.path.join(workdir, 'views/*.npz'))):
            z = np.load(f); n = len(z['i']); self.at += [(len(self.maps), k) for k in range(n)]; self.info += list(z['i']); old.append(z['t'])
            self.maps.append(np.memmap(f[:-4] + '.tap', np.int8, 'r', shape=(n, 256, 16, 16))); self.scale.append(z['s'].astype(np.float32))
        self.at = np.array(self.at); self.old = np.concatenate(old).astype(np.float32)

    def fetch(self, rows, parts=16):
        """Brings many views into memory in the order they lie on the disk, which is far quicker than one by one; `get` then takes them from there."""
        rows = np.unique(rows); rows = rows[np.lexsort((self.at[rows, 1], self.at[rows, 0]))]; self.near = None; near = np.empty((len(rows), 256, 16, 16), np.int8)
        def some(a):
            for n in range(a, min(a + 256, len(rows))):
                f, k = self.at[rows[n]]; near[n] = self.maps[f][k]
        with ThreadPoolExecutor(parts) as pool:
            list(pool.map(some, range(0, len(rows), 256)))
        self.near, self.place = near, dict(zip(rows.tolist(), range(len(rows))))

    near = None

    def get(self, rows):
        out = np.empty((len(rows), 256, 16, 16), np.float32)
        for n, (f, k) in enumerate(self.at[rows]):
            r = self.place.get(int(rows[n]), -1) if self.near is not None else -1; out[n] = (self.near[r] if r >= 0 else self.maps[f][k]) * self.scale[f][k][:, None, None]
        return torch.tensor(out)


def check(net, average, V, L, pack=False):
    """How the averaged model does on validation photos."""
    keep = {k: v.clone() for k, v in net.state_dict().items()}; net.load_state_dict(average); net.drop.eval(); r = np.random.default_rng(1); out = []
    def run(rows):
        with torch.no_grad(), torch.autocast('cpu', torch.bfloat16):
            now = packed(net) if pack else {}
            return [torch.cat(o).float().numpy() for o in zip(*[torch.func.functional_call(net, now, (V.get(rows[a:a + 128]),))[2:] for a in range(0, len(rows), 128)])]
    q = r.permutation(np.where((L['kind'] == 'dish') & (L['part'] == 'val') & (L['view'] == 0) & (L['dish'] >= 0))[0])[:3000]; o = np.argsort(-run(q)[0], 1)[:, :5] == L['dish'][q][:, None]; out.append(f'dish {o[:, 0].mean():.3f}/{o.any(1).mean():.3f}')
    q = np.where((L['kind'] == 'fr') & (L['part'] == 'val') & (L['plate'] >= 0).any(1))[0]; p, t = run(q)[1], L['plate'][q] == 1; g = p > -1; one = t.sum(1) == 1; out.append(f'plate F1 {2 * (g & t).sum() / (g.sum() + t.sum()):.3f}, one food {(p[one].argmax(1) == t[one].argmax(1)).mean():.3f}')
    for k in ('overhead', 'side'):
        q = r.permutation(np.where((L['kind'] == k) & (L['part'] == 'val') & (L['view'] == 0))[0])[:700]; m = np.exp(run(q)[2]); out.append(f"{k} kcal {np.abs(m[:, 1] - L['mass'][q, 1]).mean() / L['mass'][q, 1].mean():.0%}")
    q = np.where(L['world'] & (L['part'] == 'val') & (L['view'] == 0))[0]
    if len(q):
        m = np.exp(run(q)[2]); out.append(f"world kcal {np.abs(m[:, 1] - L['mass'][q, 1]).mean() / L['mass'][q, 1].mean():.0%} of {len(q)}")
    q = np.where((L['kind'] == 'indian') & (L['part'] == 'val') & (L['view'] == 0) & (L['dish'] >= 0))[0]
    if len(q):
        out.append(f"indian {(run(q)[0].argmax(1) == L['dish'][q]).mean():.3f}")
    net.load_state_dict(keep); net.drop.train(); return ' | '.join(out)


def opinions(workdir, embeddings, foods):
    """What the larger model's dish head makes of a photo, over the same foods, in 0..1."""
    import dishes as D
    meta = json.load(open(os.path.join(workdir, 'teacher/dishes.json'))); assert meta['foods'] == foods[:len(meta['foods'])]; more = len(foods) - len(meta['foods']); foods = meta['foods']
    raw = open(os.path.join(workdir, 'teacher/dishes.bin'), 'rb').read(); n, d, h = len(foods), meta['inputs'], meta['hidden']
    f = np.frombuffer(raw[:(2 * h + 3 * n) * 4], '<f4'); q = np.frombuffer(raw[(2 * h + 3 * n) * 4:], np.int8); hs, hb, vs, us, c = np.split(f, np.cumsum([h, h, n, n]))
    w = q[:h * d].reshape(h, d).T * hs; v = q[h * d:h * d + n * h].reshape(n, h).T * vs; u = q[h * d + n * h:].reshape(n, d).T * us; ids, old = D.shipped(embeddings)
    return np.pad(np.exp(D.log_softmax((D.forward((w, hb, v, u, c), embeddings * meta['embeddingScale']) + D.start_from(old, ids, foods)) / meta['temperature'])), ((0, 0), (0, more)))


def main(workdir, epochs, again=False, pack=False):
    torch.manual_seed(0); torch.set_num_threads(4); rng = np.random.default_rng(0)
    V = Views(workdir); L = describe(workdir, V.info); crops = L['kind'] == 'crop'; L['old'][crops] = V.old[crops]; L['world'] = np.zeros(len(V.info), bool); share = MIX
    if pack:
        z = np.load(os.path.join(workdir, 'seen1.npz')); assert (z['i'] == np.array(V.info)).all(); share = PACK_MIX
        _, close, L['world'], short = set_apart(V.info, L, z['f']); L['part'][L['world'] & (np.array([sum(map(ord, s)) % 8 for s in short]) == 0)] = 'val'; L['part'][close] = 'none'; del z
    L['listed'] = (L['plate'] == 1).any(1) | (L['any'] == 1).any(1); known = {'dish': L['dish'] >= 0, 'fr': L['listed'], 'daily': L['listed'], 'crop': crops, 'indian': L['dish'] >= 0}
    pool = {k: np.where((L['kind'] == k) & (L['part'] == 'train') & known.get(k, ~np.isnan(L['mass'][:, 0])))[0] for k in share if k != 'world'}
    if pack:
        pool['world'] = np.where(L['world'] & (L['part'] == 'train'))[0]
    print({k: len(v) for k, v in pool.items()}, flush=True)
    net = Camera(workdir, len(L['foods'])).eval(); net.drop.train(); whole = os.path.join(workdir, 'camera-whole.pt')
    if again:
        first = torch.load(whole, weights_only=True)
        for k in ('plate.weight', 'plate.bias', 'dish.weight', 'dish.bias'):  # foods added since start from nothing
            now = net.state_dict()[k].clone(); now[:len(first[k])] = first[k]; first[k] = now
        net.load_state_dict(first); rows = np.where((L['kind'] == 'dish') & (L['view'] == 0) & (L['part'] == 'train'))[0]
        name = lambda i: V.info[i].split('|', 2)[2]; place = {name(i): k for k, i in enumerate(rows)}; think = torch.tensor(opinions(workdir, L['old'][rows], L['foods']).astype(np.float32))
        guess = np.array([place.get(name(i), -1) if L['kind'][i] == 'dish' else -1 for i in range(len(V.info))]); print('opinions on', len(rows), 'photos; right about', float((think.argmax(1).numpy() == L['dish'][rows]).mean()), flush=True)
    average = {k: v.clone() for k, v in net.state_dict().items()}
    count = np.bincount(L['dish'][pool['dish']], minlength=len(L['foods'])); w = 1 / np.maximum(count, 30)[L['dish'][pool['dish']]]**.5; w /= w.sum()  # a food with few photos comes up more often
    slow = [p for n, p in net.tail.named_parameters() if n.startswith('a')]; rest = [p for n, p in net.tail.named_parameters() if not n.startswith('a')]
    groups = [dict(params=slow, lr=4e-5), dict(params=rest, lr=1e-4), dict(params=[*net.dish.parameters(), *net.plate.parameters(), *net.mass.parameters()], lr=1e-3)]
    opt = torch.optim.AdamW(groups, weight_decay=.05); base = [g['lr'] * (.5 if again else 1) for g in opt.param_groups]; steps = epochs * sum(share.values()) // BATCH; it = 0; start = time.time()
    dish, plate, any_, old, told = torch.tensor(L['dish']), torch.tensor(L['plate']), torch.tensor(L['any']), torch.tensor(L['old']), torch.tensor(L['listed']); mass = torch.tensor(np.log(np.maximum(np.nan_to_num(L['mass']), 1))).float(); has = torch.tensor(~np.isnan(L['mass'])).float()
    for epoch in range(epochs):
        J = np.concatenate([rng.choice(pool[k], n, replace=n > len(pool[k]), p=w if k == 'dish' else None) for k, n in share.items()]); rng.shuffle(J); seen = np.zeros(4)
        for a in range(0, len(J) - BATCH + 1, BATCH):
            for g, lr in zip(opt.param_groups, base):
                g['lr'] = lr * min(1, (it + 1) / 300) * (.49 * (1 + math.cos(math.pi * it / steps)) + .02)
            if a % (BATCH * 600) == 0:
                V.fetch(J[a:a + BATCH * 600])
            j = J[a:a + BATCH]
            with torch.autocast('cpu', torch.bfloat16):
                x = V.get(j)
                if again:  # blend every dish with another dish, every plate with another plate; most stay mostly themselves
                    mate = np.arange(BATCH)
                    for k in ('dish', 'fr'):
                        q = np.where(L['kind'][j] == k)[0]; mate[q] = rng.permutation(q)
                    lam = torch.tensor(np.maximum(b := rng.beta(.3, .3, BATCH), 1 - b)).float(); lam[torch.tensor(mate == np.arange(BATCH))] = 1; x = x * lam[:, None, None, None] + x[mate] * (1 - lam)[:, None, None, None]
                _, e, d, p, m = [o.float() for o in (torch.func.functional_call(net, packed(net), (x,)) if pack else net(x))]
            named, listed, like, weighed = dish[j] >= 0, told[j], old[j].abs().sum(1) > 0, has[j]
            losses = [F.cross_entropy(d[named], dish[j][named], label_smoothing=.05) if named.any() else 0 * d.sum(),
                      listed_loss(p[listed], plate[j][listed].float(), any_[j][listed], .95).sum() / max(1, int(listed.sum())),
                      (F.smooth_l1_loss(m, mass[j], reduction='none', beta=.3) * weighed).sum() / weighed.sum().clamp(1),
                      (1 - (e[like] * old[j][like]).sum(1)).mean() if like.any() else 0 * e.sum()]
            if again:
                target = F.one_hot(dish[j].clamp(0), d.shape[1]).float() * .95 + .05 / d.shape[1]; known = torch.tensor(guess[j]) >= 0; target[known] = .4 * target[known] + .6 * think[guess[j][known.numpy()]]
                target = target * lam[:, None] + target[mate] * (1 - lam)[:, None]; there = plate[j].float(); mix = there * lam[:, None] + there[mate] * (1 - lam)[:, None]; there = torch.where((there >= 0) & (there[mate] >= 0), mix, there.clamp(max=-1)); pure = like & (lam > .9)
                losses[0] = -(target[named] * F.log_softmax(d[named], 1)).sum(1).mean() if named.any() else losses[0]
                losses[1] = listed_loss(p[listed], there[listed], any_[j][listed]).sum() / max(1, int(listed.sum()))
                losses[3] = (1 - (e[pure] * old[j][pure]).sum(1)).mean() if pure.any() else 0 * e.sum()
            loss = losses[0] + .35 * losses[1] + 2 * losses[2] + 3 * losses[3]
            opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 2.); opt.step(); it += 1; keep = min(.998, (1 + it) / (10 + it))
            with torch.no_grad():
                for n, v in net.state_dict().items():
                    average[n].mul_(keep).add_(v, alpha=1 - keep) if v.is_floating_point() else average[n].copy_(v)
            seen += [float(x.detach()) for x in losses]
            if it % 200 == 0:
                print(it, steps, round(time.time() - start), (seen / 200).round(3), flush=True); seen[:] = 0
        torch.save({k[5:]: v for k, v in average.items() if k.startswith('tail.')}, os.path.join(workdir, 'camera.pt')); torch.save(average, whole); print('round', epoch + 1, 'saved', check(net, average, V, L, pack), flush=True)


if __name__ == '__main__':
    pack = '--pack' in sys.argv; again = '--again' in sys.argv or pack; main(sys.argv[1], int(sys.argv[sys.argv.index('--epochs') + 1]) if '--epochs' in sys.argv else 4 if pack else 5 if again else 8, again, pack)

"""The camera as the smallest file that answers the same: app/public/models/camera/model.bin.

The graph is optimised here, once, and saved in ONNX Runtime's own format, so a phone neither
does that work nor carries the code for it (tools/engine). Of every weight only a whole number is
kept: how many steps it lies from zero, a step being a share of the typical weight of its row.
train.py --pack taught the upper layers to answer well with coarse steps. The lower ones did not
learn, so for each it was measured how much rounding it shifts the answers (`measure`; the result is
in minds.json), and each gets the steps at which a byte buys the same everywhere: three small
layers near the photo mind a thousand times more than the large ones. Small whole numbers
squeeze: three to four bits for most weights.

The file, gzipped:
  "NLM1", length of the header, header (JSON), then
  the ONNX Runtime file with the weights cut out,
  the steps (float32, one a row), and the whole numbers, layer after layer: low bytes, then high.
packages/food-recognition/src/unpack-model.js puts it together again.

Needs onnxruntime of the version in app/package.json.
"""
import gzip, json, os, struct, sys, tempfile
import numpy as np
import onnx
import onnxruntime as ort
from onnx import numpy_helper

LARGE = 150000
STEP, STEP_SMALL = .4, .03  # of the layers that learned with them, as in train.py: large ones and small ones
NOISE = 2e-9  # how far rounding one weight may shift the answers, as a share of how much they vary
MINDS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'minds.json')


def row_axis(graph, name):
    """Along which axis the rows lie: one output of the layer each."""
    for n in graph.node:
        if name in n.input:
            if n.op_type in ('MatMul', 'FusedMatMul'):
                return -1
            if n.op_type == 'Gemm':
                return 0 if any(a.name == 'transB' and a.i for a in n.attribute) else -1
            return 0


def learned(name, a):
    """Is it one of the layers train.py trains?"""
    return any(x in name for x in ('stages.3.', 'stages.2.blocks.8', 'stages.2.blocks.9', 'final_conv', 'head')) or 'MatMul' in name


def rounded(a, axis, share):
    rows = np.moveaxis(a, axis, 0).reshape(a.shape[axis], -1); step = (share * np.sqrt((rows.astype(np.float64)**2).mean(1)).clip(1e-9)).astype(np.float32); q = np.rint(rows / step[:, None]).astype(np.int32)
    back = (q.astype(np.float32) * step[:, None]).astype(np.float32).reshape(np.moveaxis(a, axis, 0).shape); return q, step, np.ascontiguousarray(np.moveaxis(back, 0, axis))


def measure(better, photos):
    """[size, shift] of every layer: how far the features move, as a share of their variance, when it alone is rounded to a tenth."""
    m = onnx.load(better); o = ort.SessionOptions(); o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL; out = []
    def look():
        s = ort.InferenceSession(m.SerializeToString(), o, providers=['CPUExecutionProvider']); return np.concatenate([s.run(None, {'pixel_values': x[None]})[1] for x in photos])
    f = look()
    for i in m.graph.initializer:
        a = numpy_helper.to_array(i)
        if a.dtype == np.float32 and a.size >= 2000:
            i.CopyFrom(numpy_helper.from_array(rounded(a, row_axis(m.graph, i.name), .1)[2], i.name)); out.append([a.size, float(((look() - f)**2).mean() / f.var())]); i.CopyFrom(numpy_helper.from_array(a, i.name))
    return out


def pack(full, out, noise=NOISE, step=STEP, step_small=STEP_SMALL):
    """`full`: the ONNX file in full precision."""
    minds = json.load(open(MINDS))
    with tempfile.TemporaryDirectory() as tmp:
        better, final = os.path.join(tmp, 'a.onnx'), os.path.join(tmp, 'a.ort'); o = ort.SessionOptions(); o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_EXTENDED; o.optimized_model_filepath = better
        ort.InferenceSession(full, o, providers=['CPUExecutionProvider']); m = onnx.load(better); layers = []; n = -1
        for i in m.graph.initializer:
            a = numpy_helper.to_array(i)
            if a.dtype != np.float32 or a.size < 2000:
                continue
            n += 1; size, shift = minds[n]; assert size == a.size, 'the model changed: measure its layers again'
            # Rounding shifts the answers with the square of the step.
            share = (step if a.size >= LARGE else step_small) if learned(i.name, a) else min(.5, .1 * (noise * size / max(shift, 1e-12))**.5)
            axis = row_axis(m.graph, i.name); q, table, whole = rounded(a, axis, share); i.CopyFrom(numpy_helper.from_array(whole, i.name)); layers.append((whole.tobytes(), q, table, axis))
        onnx.save(m, better); o = ort.SessionOptions(); o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL; o.optimized_model_filepath = final; o.add_session_config_entry('session.save_model_format', 'ORT'); ort.InferenceSession(better, o, providers=['CPUExecutionProvider'])
        whole = open(final, 'rb').read()
    at = []
    for data, q, step, axis in layers:
        k = whole.find(data); assert k >= 0 and whole.find(data, k + 1) < 0, 'a layer is not in the file as it is'; at.append(k)
    order = np.argsort(at); rest, tables, planes, head, end = [], [], [], [], 0
    for n in order:
        data, q, step, axis = layers[n]; rest.append(whole[end:at[n]]); end = at[n] + len(data); tables.append(step.astype('<f4').tobytes()); wide = int(np.abs(q).max() > 127)
        flat = q.astype('<i2' if wide else 'i1'); b = np.frombuffer(flat.tobytes(), np.uint8).reshape(-1, 2 if wide else 1); planes += [b[:, j].tobytes() for j in range(b.shape[1])]
        head.append([int(at[n]), int(q.shape[0]), int(q.shape[1]), wide, int(axis == -1)])
    rest.append(whole[end:]); h = json.dumps(dict(size=len(whole), layers=head), separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4); rest = b''.join(rest); rest_padded = rest + b'\0' * (-len(rest) % 4)
    body = b'NLM1' + struct.pack('<I', len(h)) + h + rest_padded + b''.join(tables) + b''.join(planes); os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'wb') as f:
        f.write(gzip.compress(body, 9, mtime=0))
    return whole

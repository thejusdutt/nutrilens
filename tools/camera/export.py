"""The tuned camera as the one file the app downloads: 13 MB, from 45 in full precision.

Usage: python export.py <workdir>     after train.py; writes app/public/models/camera/model.onnx
"""
import os, subprocess, sys, tempfile
import numpy as np
import onnxruntime as ort
import torch
from labels import ROOT
from train import Tail, small


class Whole(torch.nn.Module):
    def __init__(self, workdir):
        super().__init__(); m = small(workdir); Tail(m).load_state_dict(torch.load(os.path.join(workdir, 'camera.pt'), weights_only=True)); self.m = m

    def forward(self, x):
        f = self.m.final_conv(self.m.stages(self.m.stem(x))).mean((2, 3)); return self.m.head.fc(f), f


if __name__ == '__main__':
    model = Whole(sys.argv[1]).eval(); x = torch.rand(1, 3, 256, 256); out = os.path.join(ROOT, 'app/public/models/camera/model.onnx'); os.makedirs(os.path.dirname(out), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        full = os.path.join(tmp, 'full.onnx')
        torch.onnx.export(model, (x,), full, input_names=['pixel_values'], output_names=['image_embeds', 'features'], opset_version=17, dynamo=False)
        # The big layers in 8 bits, the small ones, where it shows, in 16.
        subprocess.run(['node', os.path.join(ROOT, 'tools/slim-model.mjs'), full, out, '--int8-limit', '1', '--int8-from', '150000'], check=True)
    want, got = [y.detach().numpy()[0] for y in model(x)], ort.InferenceSession(out).run(None, {'pixel_values': x.numpy()})
    for a, b, name in zip(want, got, ('embedding', 'features')):
        print(name, 'the same to', round(float(a @ b[0] / np.linalg.norm(a) / np.linalg.norm(b[0])), 5))

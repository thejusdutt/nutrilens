/**
 * What the shipped camera sees in pieces of photos, for close.py and portions.py.
 * Usage: node look.mjs <pieces.json> <out> <part> <parts> [another model.onnx]
 * pieces.json: [[photo, width, height, [[kind, x, y, size], …]], …]; of the kinds `middle` and
 * `whole` (squeezed) the place does not matter. Writes <out>.<part>.bin (float32,
 * 1,024 a piece, or what the other model gives first) and <out>.<part>.json (which pieces, counted through the file).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';
import { crop, resizeShortestSide, centerCrop, squeeze, toTensor } from '@nutrilens/image-preprocess';
import { unpackModel } from '@nutrilens/food-recognition';
import { decodeImage } from '../../eval/lib/node-runtime.mjs';

const [, , list, out, part, parts, other] = process.argv;
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const photos = JSON.parse(readFileSync(list, 'utf8'));
const session = await (ort.default ?? ort).InferenceSession.create(other ?? await unpackModel(new Uint8Array(readFileSync(join(root, 'app/public/models/camera/model.bin')))), { intraOpNumThreads: 1 });
const { Tensor } = ort.default ?? ort;
const seen = []; const which = []; let at = 0;
for (const [n, [file, width, , pieces]] of photos.entries()) {
  if (n % parts === Number(part)) {
    const image = await decodeImage(readFileSync(file));
    const k = image.width / width;
    for (const [i, [kind, x, y, size]] of pieces.entries()) {
      const from = kind === 'middle' || kind === 'whole' ? image : crop(image, ...[x, y, size, size].map((v) => Math.round(v * k)));
      const piece = kind === 'whole' ? squeeze(image, 256) : centerCrop(resizeShortestSide(from, 256), 256, 256);
      const t = toTensor(piece, { mean: [0, 0, 0], std: [1, 1, 1] });
      seen.push(Float32Array.from((await session.run({ pixel_values: new Tensor('float32', t.data, t.dims) }))[other ? session.outputNames[0] : 'features'].data));
      which.push(at + i);
    }
  }
  at += pieces.length;
}
const wide = seen[0]?.length ?? 0;
const all = new Float32Array(seen.length * wide);
seen.forEach((f, i) => all.set(f, i * wide));
writeFileSync(`${out}.${part}.bin`, Buffer.from(all.buffer));
writeFileSync(`${out}.${part}.json`, JSON.stringify(which));

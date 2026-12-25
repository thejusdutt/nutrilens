/**
 * What the shipped camera sees in pieces of photos, for close.py.
 * Usage: node look.mjs <pieces.json> <out> <part> <parts>
 * pieces.json: [[photo, width, height, [[kind, x, y, size], …]], …]. Writes <out>.<part>.bin (1,024
 * float32 a piece) and <out>.<part>.json (which pieces, counted through the file).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';
import { crop, resizeShortestSide, centerCrop, toTensor } from '@nutrilens/image-preprocess';
import { unpackModel } from '@nutrilens/food-recognition';
import { decodeImage } from '../../eval/lib/node-runtime.mjs';

const [, , list, out, part, parts] = process.argv;
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const photos = JSON.parse(readFileSync(list, 'utf8'));
const session = await (ort.default ?? ort).InferenceSession.create(await unpackModel(new Uint8Array(readFileSync(join(root, 'app/public/models/camera/model.bin')))), { intraOpNumThreads: 1 });
const { Tensor } = ort.default ?? ort;
const seen = []; const which = []; let at = 0;
for (const [n, [file, width, , pieces]] of photos.entries()) {
  if (n % parts === Number(part)) {
    const image = await decodeImage(readFileSync(file));
    const k = image.width / width;
    for (const [i, [, x, y, size]] of pieces.entries()) {
      const piece = centerCrop(resizeShortestSide(crop(image, ...[x, y, size, size].map((v) => Math.round(v * k))), 256), 256, 256);
      const t = toTensor(piece, { mean: [0, 0, 0], std: [1, 1, 1] });
      seen.push(Float32Array.from((await session.run({ pixel_values: new Tensor('float32', t.data, t.dims) })).features.data));
      which.push(at + i);
    }
  }
  at += pieces.length;
}
const all = new Float32Array(seen.length * 1024);
seen.forEach((f, i) => all.set(f, i * 1024));
writeFileSync(`${out}.${part}.bin`, Buffer.from(all.buffer));
writeFileSync(`${out}.${part}.json`, JSON.stringify(which));

/** Copy the onnxruntime-web runtime the app loads into app/public/ort, so it is
 * served (and cacheable offline) from a stable path. */
import { mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Prefer the app workspace's resolution (root node_modules may hold a
// different version hoisted for @huggingface/transformers' build tooling).
const src = [
  join(root, 'app/node_modules/onnxruntime-web/dist'),
  join(root, 'node_modules/onnxruntime-web/dist'),
].find(existsSync);
const dst = join(root, 'app/public/ort');
rmSync(dst, { recursive: true, force: true }); // drop files from older ORT versions
mkdirSync(dst, { recursive: true });
// The plain build only; app/src/workers/inference-worker.js says why.
const files = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];
for (const f of files) copyFileSync(join(src, f), join(dst, f));
console.log(`copied ${files.length} ORT runtime files -> app/public/ort`);

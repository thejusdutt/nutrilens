/**
 * Copy the runtime that computes the camera model into app/public/ort, so it is served
 * (and kept offline) from a stable path. It is our own small build of ONNX Runtime:
 * tools/engine/build.sh. The JavaScript around it comes from npm, so the versions must agree.
 */
import { mkdirSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'tools/engine');
const dst = join(root, 'app/public/ort');
const BUILT_FROM = '1.27.0';
const { version } = JSON.parse(readFileSync(['app/node_modules', 'node_modules'].map((d) => join(root, d, 'onnxruntime-web/package.json'))
  .find((f) => { try { return readFileSync(f); } catch { return false; } }), 'utf8'));
if (version !== BUILT_FROM) throw new Error(`onnxruntime-web is ${version}, tools/engine was built from ${BUILT_FROM}: run tools/engine/build.sh`);
rmSync(dst, { recursive: true, force: true }); // drop files from older versions
mkdirSync(dst, { recursive: true });
const files = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];
for (const f of files) copyFileSync(join(src, f), join(dst, f));
console.log(`copied ${files.length} runtime files -> app/public/ort`);

/**
 * Rewrite a float32 ONNX model so its weights are stored in 16 bits (or 8, where
 * that loses little) and expanded to float32 when the model is loaded.
 *
 * The usual fp16 export computes in fp16 as well. ONNX Runtime's CPU and WASM
 * backends have no fp16 kernels for most of it and convert back and forth around
 * every layer. This file is the same size, gives the same answers and runs about a
 * quarter faster, because only the storage is 16-bit: each weight gets a Cast node
 * that the runtime folds away once, at load.
 *
 * Works on the protobuf directly, so the build needs nothing but Node.
 *
 * Usage: node tools/slim-model.mjs <fp32.onnx> <out.onnx> [--int8-limit 0.012] [--int8-from 100000]
 *   --int8-limit  store a weight in 8 bits when that changes it by less than this
 *                 share (default 0: never)
 *   --int8-from   and only when it has at least this many numbers. The small layers
 *                 near the photo are a sliver of the file and where 8 bits hurt most
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [src, dst] = process.argv.slice(2);
const limitAt = process.argv.indexOf('--int8-limit');
const LIMIT = limitAt < 0 ? 0 : Number(process.argv[limitAt + 1]);
const fromAt = process.argv.indexOf('--int8-from');
const FROM = fromAt < 0 ? 0 : Number(process.argv[fromAt + 1]);
const FLOAT = 1; const INT8 = 3; const FLOAT16 = 10;

// --- just enough protobuf ---------------------------------------------------
function* fields(buf) {
  let p = 0;
  const varint = () => { let v = 0; let m = 1; for (;;) { const b = buf[p++]; v += (b & 127) * m; if (b < 128) return v; m *= 128; } };
  while (p < buf.length) {
    const start = p; const key = varint(); const type = key & 7; const id = Math.floor(key / 8);
    let value;
    if (type === 0) value = varint();
    else if (type === 2) { const n = varint(); value = buf.subarray(p, p + n); p += n; } else { const n = type === 1 ? 8 : 4; value = buf.subarray(p, p + n); p += n; }
    yield { id, type, value, raw: buf.subarray(start, p) };
  }
}
const varint = (v) => { const out = []; while (v > 127) { out.push((v % 128) | 128); v = Math.floor(v / 128); } out.push(v); return Buffer.from(out); };
const int = (id, v) => Buffer.concat([varint(id * 8), varint(v)]);
const bytes = (id, v) => { const b = typeof v === 'string' ? Buffer.from(v) : v; return Buffer.concat([varint(id * 8 + 2), varint(b.length), b]); };

const tensor = (name, type, dims, data) => bytes(5, Buffer.concat([...dims.map((d) => int(1, d)), int(2, type), bytes(8, name), bytes(9, data)]));
const node = (op, inputs, output, attribute) => bytes(1, Buffer.concat([
  ...inputs.map((i) => bytes(1, i)), bytes(2, output), bytes(3, `${output}/expand_${op}`), bytes(4, op), ...(attribute ? [bytes(5, attribute)] : [])]));
/** Cast attribute: to = FLOAT (AttributeProto: name 1, i 3, type 20 = INT). */
const toFloat = Buffer.concat([bytes(1, 'to'), int(3, FLOAT), int(20, 2)]);

// --- number formats -----------------------------------------------------------
const f32 = new Float32Array(1); const u32 = new Uint32Array(f32.buffer);
/** Nearest float16, ties to even. */
function half(v) {
  f32[0] = v; const x = u32[0]; const sign = (x >>> 16) & 0x8000; const a = x & 0x7fffffff;
  if (a >= 0x47800000) return sign | 0x7c00;
  if (a < 0x38800000) { // subnormal in float16
    if (a < 0x33000000) return sign;
    const e = 126 - (a >>> 23); const m = (a & 0x7fffff) | 0x800000; const q = m >>> e; const rest = m & ((1 << e) - 1); const mid = 1 << (e - 1);
    return sign | (q + (rest > mid || (rest === mid && (q & 1)) ? 1 : 0));
  }
  const q = (a - 0x38000000) >>> 13; const rest = a & 0x1fff;
  return sign | (q + (rest > 0x1000 || (rest === 0x1000 && (q & 1)) ? 1 : 0));
}

/** 8-bit weights with one scale per slice along `axis`, and how far off they are. */
function eightBits(w, dims, axis) {
  const n = dims[axis]; const inner = dims.slice(axis + 1).reduce((a, b) => a * b, 1);
  const at = (i) => Math.floor(i / inner) % n; const max = new Float32Array(n);
  for (let i = 0; i < w.length; i++) max[at(i)] = Math.max(max[at(i)], Math.abs(w[i]));
  const scale = max.map((m) => (m || 1) / 127); const q = new Int8Array(w.length); let off = 0; let all = 0;
  for (let i = 0; i < w.length; i++) { const s = scale[at(i)]; q[i] = Math.round(w[i] / s); off += (q[i] * s - w[i]) ** 2; all += w[i] ** 2; }
  return { q, scale, error: Math.sqrt(off / all), dims: dims.map((d, i) => (i === axis ? d : 1)) };
}

// --- rewrite ------------------------------------------------------------------
const model = [...fields(readFileSync(src))];
const graph = [...fields(model.find((f) => f.id === 7).value)];
const text = (b) => Buffer.from(b).toString();
const usedBy = new Map();
for (const f of graph) {
  if (f.id !== 1) continue;
  const parts = [...fields(f.value)]; const op = text(parts.find((p) => p.id === 4).value);
  for (const p of parts) if (p.id === 1) usedBy.set(text(p.value), (usedBy.get(text(p.value)) ?? new Set()).add(op));
}
const expand = []; const rest = []; let count8 = 0; let count16 = 0;
for (const f of graph) {
  const t = f.id === 5 ? [...fields(f.value)] : null;
  const get = (id) => t.find((x) => x.id === id)?.value;
  if (!t || get(2) !== FLOAT || !get(9) || get(9).length < 1024) { rest.push(f.raw); continue; }
  const name = text(get(8)); const raw = get(9);
  // dims may be packed into one field or repeated
  const dims = t.filter((x) => x.id === 1).flatMap((x) => (x.type === 0 ? [x.value] : [...fields(Buffer.concat([varint(8), x.value]))].map((y) => y.value)));
  const w = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const layer = [...(usedBy.get(name) ?? [])].every((op) => ['Conv', 'MatMul', 'Gemm'].includes(op)) && dims.length >= 2;
  const best = LIMIT > 0 && layer && w.length >= FROM ? (dims.length === 2 ? [0, 1] : [0]).map((a) => eightBits(w, dims, a)).sort((a, b) => a.error - b.error)[0] : null;
  if (best && best.error < LIMIT) {
    rest.push(tensor(`${name}/i8`, INT8, dims, Buffer.from(best.q.buffer)), tensor(`${name}/scale`, FLOAT, best.dims, Buffer.from(best.scale.buffer)));
    expand.push(node('Cast', [`${name}/i8`], `${name}/f`, toFloat), node('Mul', [`${name}/f`, `${name}/scale`], name)); count8 += w.length;
  } else {
    rest.push(tensor(`${name}/f16`, FLOAT16, dims, Buffer.from(Uint16Array.from(w, half).buffer)));
    expand.push(node('Cast', [`${name}/f16`], name, toFloat)); count16 += w.length;
  }
}
const out = Buffer.concat(model.map((f) => (f.id === 7 ? bytes(7, Buffer.concat([...expand, ...rest])) : f.raw)));
writeFileSync(dst, out);
console.log(`${dst}: ${(out.length / 1e6).toFixed(1)} MB; ${(count16 / 1e6).toFixed(1)} M weights in 16 bits, ${(count8 / 1e6).toFixed(1)} M in 8`);

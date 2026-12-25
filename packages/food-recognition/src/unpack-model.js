/**
 * The camera arrives as a small file of whole numbers (tools/camera/pack.py says how it is
 * made). This puts the file ONNX Runtime reads together again: 45 MB from about 7.
 */

/**
 * @param {Uint8Array} bytes the packed model; anything else is given back as it is
 * @returns {Promise<Uint8Array>}
 */
export async function unpackModel(bytes) {
  let b = bytes;
  // Some hosts send it with Content-Encoding: gzip, and then fetch has opened it already.
  if (b[0] === 0x1f && b[1] === 0x8b) {
    b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'NLM1') return bytes;
  if (b.byteOffset % 4) b = b.slice();
  let p = 8 + new DataView(b.buffer, b.byteOffset).getUint32(4, true);
  const { size, layers } = JSON.parse(new TextDecoder().decode(b.subarray(8, p)));
  const out = new Uint8Array(size);

  // Everything that is not a weight, in the gaps between the layers.
  let to = 0;
  for (const [at, rows, each] of [...layers, [size, 0, 0]]) {
    out.set(b.subarray(p, p + at - to), to);
    p += at - to;
    to = at + rows * each * 4;
  }
  p = (p + 3) & ~3;
  const steps = new Float32Array(b.buffer, b.byteOffset + p, layers.reduce((n, l) => n + l[1], 0));
  p += steps.byteLength;

  let row = 0;
  for (const [at, rows, each, wide, across] of layers) {
    const n = rows * each;
    const low = b.subarray(p, p + n);
    const high = wide ? b.subarray(p + n, p + 2 * n) : null;
    p += wide ? 2 * n : n;
    // Written straight into place when it lies on a multiple of four, as it does in practice.
    const w = at % 4 ? new Float32Array(n) : new Float32Array(out.buffer, at, n);
    const [stride, next] = across ? [rows, 1] : [1, each]; // `across`: a row of outputs is a column of the file
    for (let r = 0, i = 0; r < rows; r++) {
      const step = steps[row++];
      for (let k = 0, o = r * next; k < each; k++, i++, o += stride) {
        w[o] = (high ? low[i] | (high[i] << 24 >> 16) : low[i] << 24 >> 24) * step;
      }
    }
    if (at % 4) out.set(new Uint8Array(w.buffer), at);
  }
  return out;
}

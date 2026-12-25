import { describe, it, expect } from 'vitest';
import { gzipSync } from 'node:zlib';
import { unpackModel } from '../src/unpack-model.js';

/** A file of 4 + 16 + 4 + 16 + 3 bytes: gap, a 2×2 layer by rows, gap, a 2×2 layer by columns, tail. */
function packed() {
  const head = Buffer.from(JSON.stringify({ size: 43, layers: [[4, 2, 2, 0, 0], [24, 2, 2, 1, 1]] }));
  const padded = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, ' ')]);
  const length = Buffer.alloc(4); length.writeUInt32LE(padded.length);
  const rest = Buffer.concat([Buffer.from('AAAABBBBCCC'), Buffer.alloc(1)]);
  const steps = Buffer.from(new Float32Array([0.5, 2, 1, 0.25]).buffer);
  const small = Buffer.from(new Int8Array([1, -2, 3, -128]).buffer);
  const wide = Buffer.from(new Int16Array([300, -300, 4, -1]).buffer);
  const plane = (k) => Buffer.from([0, 1, 2, 3].map((i) => wide[i * 2 + k]));
  return Buffer.concat([Buffer.from('NLM1'), length, padded, rest, steps, small, plane(0), plane(1)]);
}

const floats = (out, at) => [...new Float32Array(out.slice(at, at + 16).buffer)];

describe('unpackModel', () => {
  it('puts weights and the rest back where they were', async () => {
    for (const file of [packed(), gzipSync(packed())]) { // some hosts open the gzip on the way
      const out = await unpackModel(new Uint8Array(file));
      expect(out.length).toBe(43);
      expect(Buffer.from(out.slice(0, 4)).toString()).toBe('AAAA');
      expect(floats(out, 4)).toEqual([0.5, -1, 6, -256]);
      expect(Buffer.from(out.slice(20, 24)).toString()).toBe('BBBB');
      // The first row of outputs is the first column of the file.
      expect(floats(out, 24)).toEqual([300, 1, -300, -0.25]);
      expect(Buffer.from(out.slice(40)).toString()).toBe('CCC');
    }
  });

  it('gives any other model back as it is', async () => {
    const onnx = new Uint8Array([8, 7, 18, 4, 1]);
    expect(await unpackModel(onnx)).toBe(onnx);
  });
});

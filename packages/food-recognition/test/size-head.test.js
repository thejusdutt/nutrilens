import { describe, it, expect } from 'vitest';
import { SizeHead } from '../src/index.js';

/** Two inputs, one hidden unit that carries the first, and what the four make of it. */
function head(over = {}) {
  const floats = new Float32Array([0.1, 0, 0.1, 0.1, 0.1, 0.1, 0, 0, 0, 0]); // hidden: scale, bias; the four: scales, biases
  const ints = new Int8Array([10, 0, 50, 20, 30, -10]);
  const buffer = new Uint8Array(floats.byteLength + ints.byteLength);
  buffer.set(new Uint8Array(floats.buffer)); buffer.set(new Uint8Array(ints.buffer), floats.byteLength);
  return new SizeHead({ inputs: 2, hidden: 1, scale: 1, floor: 1, ...over }, buffer.buffer);
}

describe('SizeHead', () => {
  it('judges both looks together, whatever their strength', () => {
    const [kcal, protein, , fat] = head().read(Float32Array.of(3, 0), Float32Array.of(5, 0)); // points along the first input: 1 → hidden 1
    expect(kcal).toBeCloseTo(Math.exp(5) - 1, 1);
    expect(protein).toBeCloseTo(Math.exp(2) - 1, 3);
    expect(fat).toBe(0); // never below nothing
    const [aside] = head().read(Float32Array.of(3, 4), Float32Array.of(3, 4)); // 0.6 of the way
    expect(aside).toBeCloseTo(Math.exp(3) - 1, 2);
  });

  it('refuses a file that does not fit its description', () => {
    expect(() => head({ hidden: 2 })).toThrow(/does not match/);
  });
});

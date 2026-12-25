/** Log-odds, kept finite. */
export const logit = (p) => { const c = Math.min(1 - 1e-4, Math.max(1e-4, p)); return Math.log(c / (1 - c)); };

/**
 * One layer of a network with its weights in 8 bits: outputs × inputs, row by row, with a
 * scale and a bias for each output.
 *
 * @param {Float32Array} scale
 * @param {Float32Array} bias
 * @param {Int8Array} weights
 * @returns {(x: Float32Array) => Float32Array}
 */
export function eightBits(scale, bias, weights) {
  return (x) => bias.map((b, r) => {
    let s = 0;
    for (let i = 0, at = r * x.length; i < x.length; i++) s += weights[at + i] * x[i];
    return s * scale[r] + b;
  });
}

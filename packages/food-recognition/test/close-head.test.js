import { describe, it, expect } from 'vitest';
import { CloseHead, closerLooks, FoodRecognizer } from '../src/index.js';

const DISH = 'Dosa (plain)';
/** Two features: how white and how orange a piece is. */
function head() {
  const foods = [
    { id: 'cam:coconut-chutney', company: [-0.5, -0.5, -3, -3, -3, -3] },
    { id: 'cam:sambar', company: [-0.5, -0.5, -3, -3, -3, -3] },
  ];
  const buffer = new ArrayBuffer(2 * 8 + 4);
  new Float32Array(buffer, 0, 4).set([0.1, 0.1, -4, -4]);
  new Int8Array(buffer, 16).set([100, -100, -100, 100]);
  return new CloseHead({ inputs: 2, scale: 1, weights: [0.5, 0.3, 0.6, 1], minProb: 0.45, minElse: 0.7, foods }, buffer);
}
const white = Float32Array.of(1, 0); const orange = Float32Array.of(0, 1); const plate = Float32Array.of(0, 0);

describe('looking closer around a dish', () => {
  it('covers the whole photo in overlapping pieces', () => {
    const { small, large } = closerLooks(600, 800);
    expect(large.map((p) => [p.x, p.y])).toEqual([[0, 0], [228, 0], [0, 428], [228, 428]]);
    expect(Math.min(...small.map((p) => p.x))).toBe(0);
    expect(Math.max(...small.map((p) => p.x + p.size))).toBe(600);
    expect(Math.max(...small.map((p) => p.y + p.size))).toBe(800);
    const steps = [...new Set(small.map((p) => p.x))].sort((a, b) => a - b);
    for (let i = 1; i < steps.length; i++) expect(steps[i] - steps[i - 1]).toBeLessThan(small[0].size * 0.65);
  });

  it('lists what is there, and not what is not', () => {
    const h = head();
    const small = [plate, white, white, plate].map((f) => h.read(f));
    expect(h.judge(small, DISH).map((f) => f.id)).toEqual(['cam:coconut-chutney']);
    expect(h.judge(small, DISH)[0].or.map((f) => f.id)).toEqual(['cam:sambar']); // what else it might be
    expect(h.judge([plate, plate].map((f) => h.read(f)), DISH)).toEqual([]);
  });

  it('asks for more proof beside a dish that seldom has it', () => {
    const h = head();
    const once = [h.read(Float32Array.of(0, 0.5)), h.read(plate)];
    const beside = (dish) => h.judge(once, dish).length;
    expect([beside(DISH), beside('Cheesecake')]).toEqual([1, 0]);
  });

  it('sends every piece through the camera once, and takes foods it does not know from the plate head', async () => {
    let looks = 0;
    const zeroShot = { embed: async () => { looks++; return { features: orange }; } };
    const plateHead = { read: () => ({}), beside: () => [{ id: 'cam:chips', prob: 0.9 }, { id: 'cam:sambar', prob: 0.9 }, { id: 'cam:peas', prob: 0.5 }] };
    const photo = { data: new Uint8ClampedArray(60 * 80 * 4), width: 60, height: 80 };
    const found = await new FoodRecognizer(zeroShot, [], null, plateHead, head()).lookAround(photo, 'Cheesecake');
    const { small, large } = closerLooks(60, 80);
    expect(looks).toBe(small.length + large.length); // a dosa would do with the small ones
    expect(found.map((f) => f.id)).toContain('cam:chips');
    expect(found.map((f) => f.id)).not.toContain('cam:peas');
  });
});

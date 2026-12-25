import { describe, it, expect } from 'vitest';
import { GOES_WITH, mainFirst } from '../src/index.js';

describe('GOES_WITH', () => {
  it('never lists a dish as its own companion', () => {
    for (const [main, sides] of Object.entries(GOES_WITH)) expect(sides).not.toContain(main);
  });
});

describe('mainFirst', () => {
  const ids = (list) => mainFirst(list).map((t) => t.id);
  it('gives the plate to the main when its mains together outweigh a side', () => {
    expect(ids([{ id: 'sambar', prob: 0.38 }, { id: 'vada', prob: 0.36 }, { id: 'idli', prob: 0.17 }])).toEqual(['vada', 'sambar', 'idli']);
  });
  it('leaves a side that is clearly the photo alone', () => {
    expect(ids([{ id: 'sambar', prob: 0.7 }, { id: 'idli', prob: 0.2 }])).toEqual(['sambar', 'idli']);
  });
  it('leaves unrelated candidates alone, and an empty list', () => {
    expect(ids([{ id: 'pizza', prob: 0.4 }, { id: 'quiche', prob: 0.5 }])).toEqual(['pizza', 'quiche']);
    expect(mainFirst([])).toEqual([]);
  });
});

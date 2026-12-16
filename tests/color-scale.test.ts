import { describe, expect, it } from 'vitest';
import { MAGMA_CSS, MISSING_COLOR } from '../src/config/palette';
import { clipRange, colorFor, magmaStops, percentiles } from '../src/map/color-scale';

describe('percentiles', () => {
  it('matches numpy linear interpolation', () => {
    // np.percentile([1,2,3,4,5,6,7,8,9,10], [2, 50, 98]) -> [1.18, 5.5, 9.82]
    const xs = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
    const [p2, p50, p98] = percentiles(xs, [2, 50, 98]);
    expect(p2).toBeCloseTo(1.18, 10);
    expect(p50).toBeCloseTo(5.5, 10);
    expect(p98).toBeCloseTo(9.82, 10);
  });

  it('ignores NaN and honors keep()', () => {
    const xs = new Float64Array([NaN, 1, 100, 3, NaN]);
    expect(percentiles(xs, [50])).toEqual([3]);
    expect(percentiles(xs, [50], (i) => i !== 2)).toEqual([2]);
  });

  it('returns NaN when nothing is left', () => {
    expect(percentiles([NaN], [2, 98]).every(Number.isNaN)).toBe(true);
  });
});

describe('clipRange', () => {
  it('widens a degenerate range', () => {
    expect(clipRange([5, 5, 5])).toEqual({ lo: 5, hi: 6 });
  });
  it('is null for no data', () => {
    expect(clipRange([])).toBeNull();
  });
});

describe('colors', () => {
  const r = { lo: 0, hi: 10 };
  it('places stops across the range', () => {
    const stops = magmaStops(r);
    expect(stops[0]![0]).toBe(0);
    expect(stops.at(-1)![0]).toBe(10);
    expect(stops.map((s) => s[1])).toEqual(MAGMA_CSS);
  });
  it('clamps at the ends and grays missing values', () => {
    expect(colorFor(-5, r)).toBe(colorFor(0, r));
    expect(colorFor(50, r)).toBe(colorFor(10, r));
    expect(colorFor(null, r)).toBe(MISSING_COLOR);
    expect(colorFor(NaN, r)).toBe(MISSING_COLOR);
    expect(colorFor(1, null)).toBe(MISSING_COLOR);
  });
});

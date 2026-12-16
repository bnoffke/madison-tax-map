// Magma color scale with p2/p98 clipping (ported from calculate_colors in
// pages/parcel_map.py), expressed as MapLibre expressions so recoloring never
// touches features one by one.
import type { ExpressionSpecification } from 'maplibre-gl';
import { MAGMA_CSS, MAGMA_STOPS, MISSING_COLOR } from '../config/palette';

export interface Range { lo: number; hi: number }

/** Linear-interpolated percentile (numpy's default) over finite values. */
export function percentiles(values: ArrayLike<number>, ps: number[], keep?: (i: number) => boolean): number[] {
  const xs: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isFinite(v) && (!keep || keep(i))) xs.push(v);
  }
  if (xs.length === 0) return ps.map(() => NaN);
  xs.sort((a, b) => a - b);
  return ps.map((p) => {
    const pos = (p / 100) * (xs.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, xs.length - 1);
    return xs[lo]! + (xs[hi]! - xs[lo]!) * (pos - lo);
  });
}

/** p2/p98 range; widened when degenerate, like the Streamlit app. */
export function clipRange(values: ArrayLike<number>, keep?: (i: number) => boolean): Range | null {
  const [lo, hi] = percentiles(values, [2, 98], keep);
  if (lo === undefined || hi === undefined || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return { lo, hi: hi === lo ? lo + 1 : hi };
}

/** The magma stops placed across [lo, hi]. */
export function magmaStops(r: Range): Array<[number, string]> {
  return MAGMA_STOPS.map(([pos], i) => [r.lo + pos * (r.hi - r.lo), MAGMA_CSS[i]!]);
}

/** CSS color for one value (legend swatches, tooltips, compare tray). */
export function colorFor(v: number | null | undefined, r: Range | null): string {
  if (v == null || !Number.isFinite(v) || !r) return MISSING_COLOR;
  const t = Math.min(1, Math.max(0, (v - r.lo) / (r.hi - r.lo)));
  for (let i = 0; i < MAGMA_STOPS.length - 1; i++) {
    const [p1, c1] = MAGMA_STOPS[i]!;
    const [p2, c2] = MAGMA_STOPS[i + 1]!;
    if (t >= p1 && t <= p2) {
      const k = (t - p1) / (p2 - p1);
      const c = c1.map((x, j) => Math.round(x + k * (c2[j]! - x)));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return MAGMA_CSS[MAGMA_CSS.length - 1]!;
}

/**
 * fill-color for a numeric input expression. Missing values (null / NaN /
 * no state yet) get `missing`. NaN is the only value not equal to itself.
 */
export function fillExpression(
  input: ExpressionSpecification,
  r: Range | null,
  missing: string = MISSING_COLOR,
): ExpressionSpecification {
  if (!r) return ['literal', missing] as unknown as ExpressionSpecification;
  const stops = magmaStops(r).flat();
  return [
    'case',
    ['!=', ['typeof', input], 'number'], missing,
    ['!=', input, input], missing,
    ['interpolate', ['linear'], input, ...stops],
  ] as unknown as ExpressionSpecification;
}

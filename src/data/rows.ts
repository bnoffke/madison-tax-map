// Arrow results -> plain JS rows. BIGINT arrives as BigInt; DECIMAL must be cast
// to DOUBLE in SQL (it arrives unscaled otherwise).

interface ArrowLike {
  toArray(): Array<{ toJSON(): Record<string, unknown> }>;
}

export type Row = Record<string, unknown>;

export function normalize(value: unknown): unknown {
  if (typeof value === 'bigint') return Number(value);
  if (value && typeof value === 'object') {
    // Arrow list/vector values
    const v = value as { toArray?: () => ArrayLike<unknown> };
    if (typeof v.toArray === 'function') return Array.from(v.toArray(), normalize);
  }
  return value;
}

export function rows<T = Row>(table: ArrowLike): T[] {
  return table.toArray().map((r) => {
    const o = r.toJSON();
    for (const k in o) o[k] = normalize(o[k]);
    return o as T;
  });
}

/** Number or null (NaN, undefined, non-numbers become null). */
export function num(v: unknown): number | null {
  if (typeof v === 'bigint') return Number(v);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

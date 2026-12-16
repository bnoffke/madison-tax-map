// Display formatting (ported from utils/formatters.py and format_metric_value).
import type { Format } from '../config/metrics';

const NA = '—';
const fin = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

const nf = (d: number) =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const cache = new Map<number, Intl.NumberFormat>();
const fmtN = (v: number, d: number) => {
  let f = cache.get(d);
  if (!f) cache.set(d, (f = nf(d)));
  return f.format(v);
};

export function currency(v: number | null | undefined, decimals = 0): string {
  if (!fin(v)) return NA;
  const s = fmtN(Math.abs(v), decimals);
  return `${v < 0 ? '−' : ''}$${s}`;
}

export function number(v: number | null | undefined, decimals = 0): string {
  return fin(v) ? fmtN(v, decimals).replace('-', '−') : NA;
}

export function percent(v: number | null | undefined, decimals = 1): string {
  return fin(v) ? `${fmtN(v * 100, decimals).replace('-', '−')}%` : NA;
}

export function area(v: number | null | undefined, decimals = 0): string {
  return fin(v) ? `${fmtN(v, decimals).replace('-', '−')} sq ft` : NA;
}

/** Compact money for tight spots: $1.2M, $640K. */
export function compactCurrency(v: number | null | undefined): string {
  if (!fin(v)) return NA;
  const a = Math.abs(v);
  const sign = v < 0 ? '−' : '';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${sign}$${Math.round(a / 1e3)}K`;
  return `${sign}$${fmtN(a, 0)}`;
}

export function formatValue(v: number | null | undefined, format: Format, decimals = 0): string {
  switch (format) {
    case 'currency': return currency(v, decimals);
    case 'currency0': return currency(v, 0);
    case 'area': return area(v, decimals);
    case 'percent': return percent(v, decimals);
    default: return number(v, decimals);
  }
}

/** Signed difference b - a, formatted like the value (calculate_metric_delta). */
export function formatDelta(a: number | null | undefined, b: number | null | undefined, format: Format, decimals = 0): string {
  if (!fin(a) || !fin(b)) return NA;
  const d = b - a;
  const body = formatValue(Math.abs(d), format, decimals);
  return (d > 0 ? '+' : d < 0 ? '\u2212' : '') + body;
}

/** Signed percent change from a fraction (0.12 -> +12.0%). */
export function signedPercent(v: number | null | undefined, decimals = 1): string {
  if (!fin(v)) return NA;
  return `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${percent(Math.abs(v), decimals)}`;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

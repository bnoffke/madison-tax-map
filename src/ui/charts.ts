// Tax history charts (ported from pages/parcel_explorer.py), drawn with
// Observable Plot. This module is lazy-loaded with the full parcel view.
import * as Plot from '@observablehq/plot';
import { TAX_SOURCE_COLORS, TREND_COLOR, VALUE_TYPE_COLORS } from '../config/palette';
import type { TaxYear } from '../data/detail';
import { compactCurrency, currency } from './format';

const FONT = "12px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const base = (width: number, height: number) => ({
  width, height,
  marginLeft: 56, marginRight: 14, marginTop: 14, marginBottom: 28,
  style: { font: FONT, color: '#424b57', overflow: 'visible' },
  x: { label: null, tickFormat: (d: number) => String(d), type: 'linear' as const, ticks: Math.max(3, Math.floor(width / 70)), nice: false },
});
const money = (v: number) => compactCurrency(v);

function trend(data: TaxYear[], key: keyof TaxYear, opts: { width: number; height: number; fmt: (v: number) => string; label: string }) {
  const rows = data.filter((d) => typeof d[key] === 'number');
  return Plot.plot({
    ...base(opts.width, opts.height),
    y: { grid: true, label: null, tickFormat: opts.fmt, nice: true, zero: false, ticks: 4 },
    marks: [
      Plot.lineY(rows, { x: 'tax_year', y: key, stroke: TREND_COLOR, strokeWidth: 2 }),
      Plot.dot(rows, { x: 'tax_year', y: key, fill: TREND_COLOR, r: 3.5, stroke: '#fff', strokeWidth: 1.5 }),
      Plot.tip(rows, Plot.pointerX({ x: 'tax_year', y: key, title: (d: TaxYear) => `${d.tax_year}\n${opts.label}: ${opts.fmt(d[key] as number)}` })),
    ],
  });
}

export function effectiveRateChart(data: TaxYear[], width: number) {
  return trend(data.filter((d) => !d.assessmentOnly), 'effective_rate', {
    width, height: 220, label: 'Effective rate', fmt: (v) => `${v.toFixed(2)}%`,
  });
}

export function netTaxChart(data: TaxYear[], width: number) {
  return trend(data.filter((d) => !d.assessmentOnly), 'net_tax', { width, height: 220, label: 'Net taxes', fmt: money });
}

export function assessedValueChart(data: TaxYear[], width: number) {
  const long = data.flatMap((d) => [
    { year: d.tax_year, type: 'Total', v: d.total_assessed_value },
    { year: d.tax_year, type: 'Land', v: d.land },
    { year: d.tax_year, type: 'Improvement', v: d.improvement },
  ]).filter((d) => d.v != null) as Array<{ year: number; type: string; v: number }>;
  const domain = ['Total', 'Land', 'Improvement'];
  return Plot.plot({
    ...base(width, 220),
    y: { grid: true, label: null, tickFormat: money, nice: true, ticks: 4 },
    color: { domain, range: domain.map((k) => VALUE_TYPE_COLORS[k]!), legend: false },
    marks: [
      Plot.lineY(long, { x: 'year', y: 'v', stroke: 'type', strokeWidth: 2 }),
      Plot.dot(long, { x: 'year', y: 'v', fill: 'type', r: 3, stroke: '#fff', strokeWidth: 1.2 }),
      Plot.tip(long, Plot.pointer({ x: 'year', y: 'v', title: (d: { year: number; type: string; v: number }) => `${d.year} · ${d.type}\n${currency(d.v)}` })),
    ],
  });
}

export function taxSourceChart(data: TaxYear[], width: number, groupBy: 'source' | 'year') {
  const sources = ['City', 'School', 'County', 'MATC'] as const;
  const field = { City: 'city_tax', School: 'school_tax', County: 'county_tax', MATC: 'matc_tax' } as const;
  const years = data.filter((d) => !d.assessmentOnly);
  // Grouped by source, years share the source's hue and get darker toward the latest.
  const long = years.flatMap((d, yi) =>
    sources.map((s) => ({ year: String(d.tax_year), source: s, v: d[field[s]], op: 0.35 + 0.65 * (yi / Math.max(1, years.length - 1)) })),
  ).filter((d) => d.v != null) as Array<{ year: string; source: string; v: number; op: number }>;
  const bySource = groupBy === 'source';
  return Plot.plot({
    width, height: 280,
    marginLeft: 56, marginRight: 10, marginTop: 14, marginBottom: bySource ? 34 : 30,
    style: { font: FONT, color: '#424b57', overflow: 'visible' },
    fx: { label: null, padding: 0.12, domain: bySource ? [...sources] : years.map((d) => String(d.tax_year)),
      tickFormat: bySource ? undefined : (d: string) => (years.length > 8 && Number(d) % 2 ? '' : d) },
    x: { type: 'band', axis: null, label: null, paddingInner: 0.12,
      domain: bySource ? years.map((d) => String(d.tax_year)) : [...sources] },
    y: { grid: true, label: null, tickFormat: money, nice: true, ticks: 5 },
    color: { domain: [...sources], range: sources.map((s) => TAX_SOURCE_COLORS[s]!) },
    opacity: { type: 'identity' },
    marks: [
      Plot.barY(long, {
        fx: bySource ? 'source' : 'year',
        x: bySource ? 'year' : 'source',
        y: 'v',
        fill: 'source',
        fillOpacity: bySource ? 'op' : 1,
        rx: 2,
        tip: true,
        title: (d: { year: string; source: string; v: number }) => `${d.year} · ${d.source}\n${currency(d.v)}`,
      }),
      Plot.ruleY([0], { stroke: '#cfcac0' }),
    ],
  });
}

// Legend: metric name, a value histogram under the magma ramp (p2..p98), and
// keys for exempt / no data / filtered out.
import { METRIC_BY_KEY, type MetricKey } from '../config/metrics';
import { MAGMA_CSS, MISSING_COLOR } from '../config/palette';
import { AREA_OVERLAYS, type AreaOverlay } from '../config/overlays';
import { colorFor, type Range } from '../map/color-scale';
import { EXEMPT_COLOR, FILTERED_COLOR } from '../map/layers';
import { h } from './dom';
import { formatValue, number } from './format';

export interface LegendInput {
  metric: MetricKey;
  overlay: 'sites' | AreaOverlay;
  range: Range | null;
  values: ArrayLike<number> | null;
  keep?: (i: number) => boolean;
  year: number | null;
  filtered: boolean;
  loading: boolean;
}

const BINS = 36;

export function renderLegend(el: HTMLElement, o: LegendInput): void {
  const m = METRIC_BY_KEY[o.metric];
  const what = o.overlay === 'sites' ? 'Parcels' : AREA_OVERLAYS[o.overlay].label;
  el.replaceChildren();
  el.append(
    h('p', { class: 'legend-title' }, m.label),
    h('p', { class: 'legend-sub' }, `${what}${o.year ? ` · ${o.year}` : ''}`),
  );
  if (o.loading || !o.range) {
    el.append(h('div', { class: 'skeleton', style: 'height:46px' }), h('div', { class: 'skeleton', style: 'width:60%' }));
    return;
  }
  const r = o.range;
  // Histogram of values across [lo, hi]; out-of-range values pile into the end bins.
  const counts = new Array<number>(BINS).fill(0);
  let n = 0;
  if (o.values) {
    for (let i = 0; i < o.values.length; i++) {
      const v = o.values[i]!;
      if (!Number.isFinite(v) || (o.keep && !o.keep(i))) continue;
      const b = Math.min(BINS - 1, Math.max(0, Math.floor(((v - r.lo) / (r.hi - r.lo)) * BINS)));
      counts[b]!++;
      n++;
    }
  }
  const max = Math.max(1, ...counts);
  const W = 292, H = 40, gap = 1.5, bw = W / BINS - gap;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Distribution of ${m.label} across ${n.toLocaleString()} ${what.toLowerCase()}`);
  counts.forEach((c, i) => {
    const bh = c === 0 ? 0 : Math.max(1.5, (c / max) * (H - 2));
    const x = i * (W / BINS);
    const lo = r.lo + (i / BINS) * (r.hi - r.lo);
    const hi = r.lo + ((i + 1) / BINS) * (r.hi - r.lo);
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', x.toFixed(2));
    rect.setAttribute('y', (H - bh).toFixed(2));
    rect.setAttribute('width', bw.toFixed(2));
    rect.setAttribute('height', bh.toFixed(2));
    rect.setAttribute('rx', '1.5');
    rect.setAttribute('fill', colorFor((lo + hi) / 2, r));
    const t = document.createElementNS(ns, 'title');
    t.textContent = `${formatValue(lo, m.format, m.decimals)} – ${formatValue(hi, m.format, m.decimals)}: ${number(c)}`;
    rect.append(t);
    svg.append(rect);
  });
  const ramp = h('div', { class: 'ramp', style: `background: linear-gradient(to right, ${MAGMA_CSS.join(', ')})` });
  const fmt = (v: number) => formatValue(v, m.format, m.decimals);
  el.append(
    svg,
    ramp,
    h('div', { class: 'ticks' },
      h('span', {}, `≤ ${fmt(r.lo)}`),
      h('span', {}, fmt((r.lo + r.hi) / 2)),
      h('span', {}, `≥ ${fmt(r.hi)}`)),
  );
  const keys = h('div', { class: 'keys' });
  if (o.overlay === 'sites') {
    keys.append(h('span', {}, h('i', { style: `background:${EXEMPT_COLOR}` }), 'Exempt / no tax'));
    keys.append(h('span', {}, h('i', { style: `background:${MISSING_COLOR}` }), 'No data'));
    if (o.filtered) keys.append(h('span', {}, h('i', { style: `background:${FILTERED_COLOR}` }), 'Filtered out'));
  } else {
    keys.append(h('span', {}, `${n} ${what.toLowerCase()}`));
  }
  keys.append(h('span', { title: 'Colors are clipped to the 2nd–98th percentile so outliers do not wash out the map.' }, 'Clipped at p2–p98'));
  el.append(keys);
}

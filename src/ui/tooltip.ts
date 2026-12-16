// One reusable hover tooltip, positioned with transforms.
import { METRICS, METRIC_BY_KEY, METRIC_VALUE_FIELD, type MetricKey } from '../config/metrics';
import { AREA_OVERLAYS, type AreaOverlay } from '../config/overlays';
import type { Areas } from '../app/areas';
import type { City } from '../app/city';
import { colorFor, type Range } from '../map/color-scale';
import { $ } from './dom';
import { area as fmtArea, compactCurrency, escapeHtml, formatValue } from './format';

const el = () => $('tooltip');

export function hideTooltip(): void {
  el().hidden = true;
}

function place(x: number, y: number) {
  const t = el();
  t.hidden = false;
  const pad = 14;
  const w = t.offsetWidth, hgt = t.offsetHeight;
  const W = window.innerWidth, H = window.innerHeight;
  let left = x + pad, top = y + pad;
  if (left + w > W - 8) left = x - w - pad;
  if (top + hgt > H - 8) top = y - hgt - pad;
  t.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
}

const row = (label: string, value: string, hl = false, sw?: string) =>
  `<dt class="${hl ? 'hl' : ''}">${sw ? `<span class="sw" style="background:${sw}"></span>` : ''}${escapeHtml(label)}</dt><dd class="${hl ? 'hl' : ''}">${escapeHtml(value)}</dd>`;

export function showSiteTooltip(city: City, id: string, metric: MetricKey, range: Range | null, x: number, y: number, extra = ''): void {
  const i = city.index.get(id);
  if (i === undefined) return hideTooltip();
  const s = city.sites;
  const taxed = city.taxed[i] === 1;
  const sub = [s.cls[i], s.use[i]].filter(Boolean).join(' · ');
  let html = `<h4>${escapeHtml(s.addr[i] ?? 'No address')}</h4><div class="sub">${escapeHtml(sub)}${s.np[i]! > 1 ? ` · ${s.np[i]} parcels` : ''}</div><dl>`;
  html += row('Assessed value', compactCurrency(s.totalValue[i]));
  html += row('Land value', compactCurrency(s.landValue[i]));
  html += row('Lot size', fmtArea(s.lotSize[i]));
  html += row('Net taxes', taxed ? compactCurrency(s.netTaxes[i]) : 'Exempt / none');
  for (const m of METRICS) {
    if (m.aggregateOnly) continue;
    const v = city.metricValues(m.key)![i]!;
    const hl = m.key === metric;
    html += row(m.label, taxed ? formatValue(v, m.format, m.decimals) : '—', hl, hl && taxed ? colorFor(v, range) : undefined);
  }
  html += `</dl>${extra ? `<div class="foot">${escapeHtml(extra)}</div>` : ''}`;
  el().innerHTML = html;
  place(x, y);
}

export function showAreaTooltip(areas: Areas, overlay: AreaOverlay, name: string, metric: MetricKey, range: Range | null, x: number, y: number, extra = ''): void {
  const a = areas.find(overlay, name);
  if (!a) return hideTooltip();
  let html = `<h4>${escapeHtml(name)}</h4><div class="sub">${AREA_OVERLAYS[overlay].singular}</div><dl>`;
  html += row('Assessed value', compactCurrency(a.total_value));
  html += row('Land value', compactCurrency(a.land_value));
  html += row('Net taxes', compactCurrency(a.net_taxes));
  for (const m of METRICS) {
    const v = a[METRIC_VALUE_FIELD[m.key]] as number | null;
    const hl = m.key === metric;
    html += row(m.label, formatValue(v, m.format, m.decimals), hl, hl ? colorFor(v, range) : undefined);
  }
  html += `</dl>${extra ? `<div class="foot">${escapeHtml(extra)}</div>` : ''}`;
  el().innerHTML = html;
  place(x, y);
}

export { METRIC_BY_KEY };

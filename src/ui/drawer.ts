// Right drawer: the drill-down for a selected parcel/building or area.
// Opens instantly from in-memory data; detail queries fill in after.
import { METRICS, METRIC_BY_KEY, METRIC_VALUE_FIELD, type MetricKey } from '../config/metrics';
import { AREA_OVERLAYS } from '../config/overlays';
import type { Areas } from '../app/areas';
import type { City } from '../app/city';
import type { Details, SiteDetail } from '../app/details';
import type { ParcelDetail } from '../data/detail';
import { colorFor } from '../map/color-scale';
import type { AppState, Selection, Store } from '../state/store';
import { h } from './dom';
import { area as fmtArea, compactCurrency, currency, formatValue, number, percent, signedPercent } from './format';

export interface DrawerContext {
  store: Store;
  city(): City | null;
  areas: Areas;
  details: Details;
  openFull(): void;
  compareAdd(): void;
  zoomTo(sel: Selection): void;
}

const VACANT_LABELS: Record<string, string> = {
  infill: 'Infill vacant lot',
  transitional: 'Transitional vacant lot',
  subdivision_edge: 'Subdivision-edge vacant lot',
};

export function vacantLabel(v: string | null): string | null {
  return v ? VACANT_LABELS[v] ?? `Vacant (${v.replace(/_/g, ' ')})` : null;
}

/** "Top 12%" / "Bottom 30%" style percentile phrasing. */
export function rankPhrase(p: number | null): string {
  if (p == null) return '';
  const pct = Math.round(p * 100);
  if (pct >= 50) return `Higher than ${Math.min(99, pct)}% of parcels`;
  return `Lower than ${Math.min(99, 100 - pct)}% of parcels`;
}

function stat(label: string, value: string, delta?: { text: string; dir: 'up' | 'down' | '' }) {
  return h('div', { class: 'stat' },
    h('div', { class: 'label' }, label),
    h('div', { class: 'value' }, value),
    delta ? h('div', { class: `delta ${delta.dir}` }, delta.text) : null);
}

export function changeDelta(pct: number | null | undefined, label = 'vs last year') {
  if (pct == null || !Number.isFinite(pct)) return undefined;
  // Neutral ink with an arrow: a rising value or bill is not an error.
  const dir = (pct > 0.0005 ? 'up' : pct < -0.0005 ? 'down' : '') as 'up' | 'down' | '';
  const arrow = dir === 'up' ? '\u25B2 ' : dir === 'down' ? '\u25BC ' : '';
  return { text: `${arrow}${signedPercent(pct)} ${label}`, dir };
}

/** Sum a field across parcels (whole-building view); null when all are null. */
export function sumField(ps: ParcelDetail[], k: keyof ParcelDetail): number | null {
  let s = 0, any = false;
  for (const p of ps) {
    const v = p[k];
    if (typeof v === 'number') { s += v; any = true; }
  }
  return any ? s : null;
}

export function unitLabel(p: ParcelDetail): string {
  if (p.unit) return `Unit ${p.unit}`;
  return p.address ?? p.parcel_id;
}

export function mountDrawer(el: HTMLElement, ctx: DrawerContext) {
  let token = 0;

  function close() {
    ctx.store.set({ selection: null, full: false });
  }

  function shell(kicker: string, title: string, meta: (Node | null)[]) {
    const body = h('div', { class: 'drawer-body' });
    const foot = h('div', { class: 'drawer-foot' });
    el.replaceChildren(
      h('div', { class: 'drawer-head' },
        h('div', { class: 'kicker' }, kicker),
        h('h2', {}, title),
        h('div', { class: 'meta' }, ...meta.filter((x): x is Node => !!x)),
        h('button', { class: 'close-btn', type: 'button', 'aria-label': 'Close details', onclick: close }, '×')),
      body, foot);
    return { body, foot };
  }

  function metricFeature(key: MetricKey, value: number | null, sub: string) {
    const m = METRIC_BY_KEY[key];
    const city = ctx.city();
    const r = city ? (m.aggregateOnly ? null : city.siteRange(key)) : null;
    return h('div', { class: 'stat feature' },
      h('div', {},
        h('div', { class: 'label' }, m.label),
        h('div', { class: 'value' }, formatValue(value, m.format, m.decimals)),
        h('div', { class: 'label' }, sub)),
      h('div', { class: 'sw', style: `background:${colorFor(value, r)}` }));
  }

  // ---- site ---------------------------------------------------------------
  function renderSite(s: AppState, sel: Extract<Selection, { kind: 'site' }>) {
    const city = ctx.city();
    const i = city?.index.get(sel.siteId);
    const my = ++token;
    if (!city || i === undefined) {
      const { body } = shell('Parcel', 'Loading…', []);
      body.append(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
      return;
    }
    const st = city.sites;
    const np = st.np[i]!;
    const building = np > 1;
    const unitView = building && !!sel.parcelId;
    const taxed = city.taxed[i] === 1;
    const key: MetricKey = METRIC_BY_KEY[s.metric].aggregateOnly ? 'nt' : s.metric;
    const value = taxed ? city.metricValues(key)![i]! : null;
    const pctl = city.percentileOf(key, value);

    const kicker = building ? (unitView ? 'Unit' : `Whole building · ${np} parcels`) : 'Parcel';
    const { body, foot } = shell(kicker, st.addr[i] ?? 'No address', [
      st.cls[i] ? h('span', { class: 'tag blue' }, st.cls[i]!) : null,
      st.use[i] ? h('span', { class: 'tag' }, st.use[i]!) : null,
    ]);

    if (building) {
      const seg = h('div', { class: 'seg two', role: 'group', 'aria-label': 'Building or unit', style: 'margin-bottom:10px' },
        h('button', { type: 'button', 'aria-pressed': String(!unitView),
          onclick: () => ctx.store.set({ selection: { ...sel, parcelId: null } }) }, 'Whole building'),
        h('button', { type: 'button', 'aria-pressed': String(unitView),
          onclick: async () => {
            if (unitView) return;
            const d = await ctx.details.site(sel.siteId);
            ctx.store.set({ selection: { ...sel, parcelId: d.parcels[0]?.parcel_id ?? null } });
          } }, 'Unit'));
      body.append(seg);
    }

    const unitSlot = h('div', {});
    const heroSlot = h('div', {});
    body.append(unitSlot, heroSlot);

    // Building-level (site) numbers are instant; unit numbers wait for the query.
    const siteHero = () => h('div', { class: 'hero' },
      metricFeature(key, value, taxed ? rankPhrase(pctl) : 'Exempt or no tax bill'),
      stat('Assessed value', compactCurrency(st.totalValue[i])),
      stat('Net taxes', taxed ? currency(st.netTaxes[i]) : 'None'),
      stat('Land value', compactCurrency(st.landValue[i])),
      stat('Lot size', fmtArea(st.lotSize[i])));
    if (!unitView) heroSlot.append(siteHero());
    else heroSlot.append(h('div', { class: 'skeleton', style: 'height:120px' }));

    const detailSlot = h('div', {}, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton', style: 'width:70%' }));
    body.append(detailSlot);

    foot.append(
      h('button', { class: 'btn primary grow', type: 'button', onclick: ctx.openFull }, 'Open full view'),
      h('button', { class: 'btn', type: 'button', onclick: ctx.compareAdd, title: 'Add to comparison' }, '+ Compare'),
      h('button', { class: 'btn', type: 'button', onclick: () => ctx.zoomTo(sel), title: 'Zoom to' }, 'Zoom'),
    );

    ctx.details.site(sel.siteId).then((d) => {
      if (my !== token) return;
      fillSite(d, sel, unitView, unitSlot, heroSlot, detailSlot, key);
    }).catch((err) => {
      if (my !== token) return;
      console.error(err);
      detailSlot.replaceChildren(h('p', { class: 'legend-sub' }, 'Could not load parcel details.'));
    });
  }

  function fillSite(d: SiteDetail, sel: Extract<Selection, { kind: 'site' }>, unitView: boolean,
    unitSlot: HTMLElement, heroSlot: HTMLElement, detailSlot: HTMLElement, key: MetricKey) {
    const ps = d.parcels;
    const unit = unitView ? ps.find((p) => p.parcel_id === sel.parcelId) ?? ps[0] : null;
    if (unitView && ps.length > 1) {
      unitSlot.append(h('label', { style: 'display:grid;gap:3px;font-size:12px;color:var(--ink-3);margin-bottom:10px' }, 'Unit',
        h('select', { style: 'height:32px;border:1px solid var(--line);border-radius:8px;padding:0 8px;background:#fff', onchange: (e: Event) => {
          ctx.store.set({ selection: { ...sel, parcelId: (e.target as HTMLSelectElement).value } });
        } }, ...ps.map((p) => h('option', { value: p.parcel_id, selected: p.parcel_id === unit?.parcel_id }, unitLabel(p))))));
    }
    const yoyOf = (p: ParcelDetail | null) => (p ? d.yoy.get(p.parcel_id) : undefined);
    const one = unit ?? (ps.length === 1 ? ps[0]! : null);

    if (unit) {
      const y = yoyOf(unit);
      const city = ctx.city()!;
      // Land efficiency falls back to the site when the unit carries no land value (condos).
      const useSite = !(unit.land_value && unit.land_value > 0);
      const i = city.index.get(sel.siteId)!;
      const v = useSite ? city.metricValues(key)![i]! : (unit[METRIC_VALUE_FIELD[key] as keyof ParcelDetail] as number | null);
      heroSlot.replaceChildren(h('div', { class: 'hero' },
        metricFeature(key, v, useSite ? 'Building value (unit has no land value)' : rankPhrase(city.percentileOf(key, v))),
        stat('Assessed value', compactCurrency(unit.total_value), changeDelta(y?.total_value_pct_change)),
        stat('Net taxes', currency(unit.net_taxes), changeDelta(y?.net_taxes_pct_change)),
        stat('Land value', compactCurrency(unit.land_value)),
        stat('Living area', unit.living_area ? fmtArea(unit.living_area) : '—')));
    } else if (one) {
      const y = yoyOf(one);
      const hero = heroSlot.querySelector('.hero');
      const stats = hero?.querySelectorAll('.stat:not(.feature)');
      // Add year-over-year deltas to the instant hero.
      const addDelta = (idx: number, pct: number | null | undefined) => {
        const dlt = changeDelta(pct);
        if (stats?.[idx] && dlt) stats[idx]!.append(h('div', { class: `delta ${dlt.dir}` }, dlt.text));
      };
      addDelta(0, y?.total_value_pct_change);
      addDelta(1, y?.net_taxes_pct_change);
    } else {
      // Whole building: sum the units' year-over-year change.
      const prevTax = ps.reduce((a, p) => a + (yoyOf(p)?.prev_net_taxes ?? 0), 0);
      const curTax = ps.reduce((a, p) => a + (p.net_taxes ?? 0), 0);
      const stats = heroSlot.querySelectorAll('.stat:not(.feature)');
      if (prevTax > 0 && stats[1]) {
        const dlt = changeDelta(curTax / prevTax - 1);
        if (dlt) stats[1].append(h('div', { class: `delta ${dlt.dir}` }, dlt.text));
      }
    }

    const p = one;
    const kv = h('dl', { class: 'kv' });
    const row = (k: string, v: string | null | undefined) => { if (v && v !== '—') kv.append(h('dt', {}, k), h('dd', {}, v)); };
    if (p) {
      row('Year built', p.year_built ? String(p.year_built) : null);
      row('Home style', p.home_style);
      row('Bedrooms', p.bedrooms ? number(p.bedrooms) : null);
      const baths = (p.full_baths ?? 0) + 0.5 * (p.half_baths ?? 0);
      row('Bathrooms', baths ? number(baths, baths % 1 ? 1 : 0) : null);
      row('Living area', p.living_area ? fmtArea(p.living_area) : null);
      row('Dwelling units', p.dwelling_units ? number(p.dwelling_units) : null);
      row('Land share of value', p.land_share != null ? percent(p.land_share) : null);
      row('Zoning', p.zoning);
    } else {
      row('Parcels', number(ps.length));
      row('Dwelling units', number(sumField(ps, 'dwelling_units')));
      row('Living area', fmtArea(sumField(ps, 'living_area')));
      const zoning = [...new Set(ps.map((x) => x.zoning).filter(Boolean))].join(', ');
      row('Zoning', zoning || null);
    }
    const tags = h('div', { class: 'meta', style: 'margin-top:10px;display:flex;gap:4px;flex-wrap:wrap' });
    const anchor = p ?? ps[0];
    const vac = vacantLabel(anchor?.vacant_context ?? null);
    if (anchor?.is_buildable_vacant) tags.append(h('span', { class: 'tag gold' }, vac ?? 'Buildable vacant lot'));
    const y = yoyOf(anchor ?? null);
    if (y?.zoning_changed) tags.append(h('span', { class: 'tag gold' }, `Rezoned${y.zoning_codes_added.length ? `: +${y.zoning_codes_added.join(', ')}` : ''}`));
    if (y?.use_changed) tags.append(h('span', { class: 'tag' }, `Use changed from ${y.prev_property_use ?? '—'}`));
    if (y?.is_newly_platted) tags.append(h('span', { class: 'tag' }, 'Newly platted'));

    const others = h('dl', { class: 'kv' });
    const city = ctx.city();
    const i = city?.index.get(sel.siteId);
    if (city && i !== undefined && city.taxed[i]) {
      for (const m of METRICS) {
        if (m.aggregateOnly || m.key === key) continue;
        others.append(h('dt', {}, m.label, ' ', h('small', {}, unitView ? '(building)' : '')),
          h('dd', {}, formatValue(city.metricValues(m.key)![i]!, m.format, m.decimals)));
      }
    }
    detailSlot.replaceChildren(tags, h('h3', { class: 'block' }, 'Property'), kv, h('h3', { class: 'block' }, 'Other measures'), others);
  }

  // ---- area ---------------------------------------------------------------
  function renderArea(s: AppState, sel: Extract<Selection, { kind: 'area' }>) {
    ++token;
    const a = ctx.areas.find(sel.overlay, sel.name);
    const cfg = AREA_OVERLAYS[sel.overlay];
    const { body, foot } = shell(cfg.singular, sel.name, [h('span', { class: 'tag blue' }, cfg.label)]);
    if (!a) {
      body.append(h('div', { class: 'skeleton' }));
      return;
    }
    const rows = ctx.areas.get(sel.overlay) ?? [];
    const field = METRIC_VALUE_FIELD[s.metric];
    const v = a[field] as number | null;
    const sorted = rows.map((r) => r[field] as number | null).filter((x): x is number => x != null).sort((x, y) => y - x);
    const rank = v != null ? sorted.indexOf(v) + 1 : 0;
    const m = METRIC_BY_KEY[s.metric];
    body.append(
      h('div', { class: 'hero' },
        h('div', { class: 'stat feature' },
          h('div', {},
            h('div', { class: 'label' }, m.label),
            h('div', { class: 'value' }, formatValue(v, m.format, m.decimals)),
            h('div', { class: 'label' }, rank ? `#${rank} of ${sorted.length} ${cfg.label.toLowerCase()}` : '')),
          h('div', { class: 'sw', style: `background:${colorFor(v, ctx.areas.range(sel.overlay, s.metric))}` })),
        stat('Assessed value', compactCurrency(a.total_value)),
        stat('Net taxes', compactCurrency(a.net_taxes)),
        stat('Land value', compactCurrency(a.land_value)),
        stat('Dwelling units', number(a.total_dwelling_units))),
    );
    const kv = h('dl', { class: 'kv' });
    for (const mm of METRICS) {
      if (mm.key === s.metric) continue;
      kv.append(h('dt', {}, mm.label), h('dd', {}, formatValue(a[METRIC_VALUE_FIELD[mm.key]] as number | null, mm.format, mm.decimals)));
    }
    kv.append(h('dt', {}, 'Taxable land area'), h('dd', {}, fmtArea(a.lot_size)));
    body.append(h('h3', { class: 'block' }, 'Measures'), kv);
    const filterKey = sel.overlay === 'area_plans' ? 'ap' : 'ad';
    foot.append(
      h('button', { class: 'btn primary grow', type: 'button', onclick: () => {
        ctx.store.set({ filters: { ap: [], ad: [], pc: null, pu: null, [filterKey]: [sel.name] }, mode: 'parcels' });
        ctx.zoomTo(sel);
      } }, 'Show its parcels'),
      h('button', { class: 'btn', type: 'button', onclick: ctx.compareAdd }, '+ Compare'),
      h('button', { class: 'btn', type: 'button', onclick: () => ctx.zoomTo(sel) }, 'Zoom'),
    );
  }

  function render(s: AppState) {
    const sel = s.selection;
    el.classList.toggle('open', !!sel && !s.full);
    if (!sel) { ++token; return; }
    if (sel.kind === 'site') renderSite(s, sel);
    else renderArea(s, sel);
  }

  ctx.store.subscribe((s, p) => {
    if (s.selection !== p.selection || s.full !== p.full || (s.selection && s.metric !== p.metric)) render(s);
  });
  render(ctx.store.get());
  return { refresh: () => render(ctx.store.get()) };
}

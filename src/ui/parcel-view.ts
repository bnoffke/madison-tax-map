// Full parcel view: a page over the map, with a small map for hopping to
// neighbors, tax history charts, nearby comparison and (for condos) a unit table.
import type { Map as MlMap } from 'maplibre-gl';
import { METRICS, METRIC_BY_KEY, METRIC_VALUE_FIELD, type MetricKey } from '../config/metrics';
import { TAX_SOURCE_COLORS } from '../config/palette';
import type { City } from '../app/city';
import type { Details, SiteDetail } from '../app/details';
import { geomBounds } from '../app/map-controller';
import type { ParcelDetail, TaxYear } from '../data/detail';
import { toLngLat } from '../data/proj';
import { addSiteHighlightLayers, addSiteLayers, createMap, siteMetricExpression } from '../map/layers';
import type { AppState, Selection, Store } from '../state/store';
import { h, prefersReducedMotion } from './dom';
import { changeDelta, rankPhrase, sumField, unitLabel, vacantLabel } from './drawer';
import { area as fmtArea, compactCurrency, currency, formatValue, number, percent, signedPercent } from './format';

export interface ParcelViewContext {
  store: Store;
  city(): City | null;
  details: Details;
  sitesUrl(): string | null;
  year(): number | null;
  share(): void;
  compareAdd(): void;
}

type SiteSel = Extract<Selection, { kind: 'site' }>;

/** Zoom (512px tiles) that shows a lot about three times its own width in a box `px` wide (lat ~43°). */
export function frameZoom(lotSqft: number, px: number): number {
  if (!Number.isFinite(lotSqft) || lotSqft <= 0 || px <= 0) return 16.5;
  const sideM = Math.sqrt(lotSqft) * 0.3048;
  const metersPerPxAtZ0 = 78271.52 * Math.cos((43.07 * Math.PI) / 180);
  const z = Math.log2((metersPerPxAtZ0 * px) / (3 * sideM));
  return Math.min(17.2, Math.max(14.5, z));
}

export function mountParcelView(el: HTMLElement, ctx: ParcelViewContext) {
  let token = 0;
  let mini: MlMap | null = null;
  let miniStatesFor: City | null = null;
  let miniSelected: string | null = null;
  let miniEl: HTMLElement | null = null;
  let sourceGroup: 'source' | 'year' = 'source';
  let unitSort: { key: string; dir: 1 | -1 } = { key: 'unit', dir: 1 };
  let chartsRO: ResizeObserver | null = null;

  const back = () => ctx.store.set({ full: false });

  function ensureMini(container: HTMLElement, center: [number, number]) {
    if (mini) {
      if (mini.getContainer().parentElement !== container) container.append(mini.getContainer());
      mini.resize();
      return mini;
    }
    const url = ctx.sitesUrl();
    if (!url) return null;
    miniEl = h('div', { style: 'position:absolute;inset:0' });
    container.append(miniEl);
    const m = createMap({ container: miniEl, center, zoom: 16.4 });
    m.setMinZoom(13);
    m.once('load', () => {
      addSiteLayers(m, url);
      addSiteHighlightLayers(m);
      m.setPaintProperty('sites-line', 'line-color', '#ffffff');
      paintMini();
      m.on('mousemove', 'sites-fill', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'sites-fill', () => { m.getCanvas().style.cursor = ''; });
      m.on('click', 'sites-fill', (e) => {
        const f = e.features?.[0];
        if (!f || f.id == null) return;
        const id = String(f.id);
        const b = geomBounds(f.geometry);
        if (b) ctx.details.hint(id, b);
        ctx.store.set({ selection: { kind: 'site', siteId: id, parcelId: null } });
      });
    });
    mini = m;
    return m;
  }

  function paintMini() {
    const m = mini, city = ctx.city();
    if (!m || !m.getSource('sites') || !city) return;
    if (miniStatesFor !== city) {
      const s = city.sites;
      for (let i = 0; i < s.n; i++) {
        const st: Record<string, number | boolean> = {};
        for (const k of ['nt', 'lv', 'ai'] as const) {
          const v = s[k][i]!;
          if (Number.isFinite(v)) st[k] = v;
        }
        if (!city.taxed[i]) st.x = true;
        m.setFeatureState({ source: 'sites', sourceLayer: 'sites', id: s.id[i]! }, st);
      }
      miniStatesFor = city;
    }
    const metric = ctx.store.get().metric;
    const key: MetricKey = METRIC_BY_KEY[metric].aggregateOnly ? 'nt' : metric;
    m.setPaintProperty('sites-fill', 'fill-color', siteMetricExpression(key, city.siteRange(key)));
    const sel = ctx.store.get().selection;
    if (miniSelected) m.removeFeatureState({ source: 'sites', sourceLayer: 'sites', id: miniSelected }, 'sel');
    miniSelected = sel?.kind === 'site' ? sel.siteId : null;
    if (miniSelected) m.setFeatureState({ source: 'sites', sourceLayer: 'sites', id: miniSelected }, { sel: true });
  }

  function card(title: string, sub: string | null, ...children: (Node | null)[]) {
    return h('section', { class: 'card panel' }, h('h3', {}, title), sub ? h('p', { class: 'sub' }, sub) : null, ...children);
  }

  function statGrid(items: Array<[string, string, ReturnType<typeof changeDelta>?]>) {
    return h('div', { class: 'hero' }, ...items.map(([l, v, d]) => h('div', { class: 'stat' },
      h('div', { class: 'label' }, l), h('div', { class: 'value' }, v),
      d ? h('div', { class: `delta ${d.dir}` }, d.text) : null)));
  }

  function render(s: AppState) {
    const sel = s.selection;
    const open = s.full && sel?.kind === 'site';
    if (!open) {
      if (!el.hidden) {
        el.classList.remove('open');
        setTimeout(() => { if (!ctx.store.get().full) el.hidden = true; }, 220);
      }
      ++token;
      chartsRO?.disconnect();
      chartsRO = null;
      return;
    }
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('open'));
    renderSite(sel as SiteSel);
  }

  function renderSite(sel: SiteSel) {
    const my = ++token;
    const city = ctx.city();
    const i = city?.index.get(sel.siteId);
    const addr = city && i !== undefined ? city.sites.addr[i] : null;
    const np = city && i !== undefined ? city.sites.np[i]! : 1;
    const building = np > 1;
    const unitView = building && !!sel.parcelId;

    const mapBox = h('div', { class: 'minimap' });
    const side = h('div', { class: 'pv-side' });
    const main = h('div', { class: 'pv-main' });
    const head = h('div', { class: 'pv-head' });

    el.replaceChildren(
      h('div', { class: 'pv-top' },
        h('button', { class: 'btn', type: 'button', onclick: back }, '← Back to map'),
        h('span', { class: 'crumb grow' }, 'Madison Tax Map · ', addr ?? 'Parcel'),
        h('button', { class: 'btn', type: 'button', onclick: ctx.compareAdd }, '+ Compare'),
        h('button', { class: 'btn', type: 'button', onclick: ctx.share }, 'Share')),
      h('div', { class: 'pv-wrap' }, head, h('div', { class: 'pv-grid' }, side, main)),
    );
    el.scrollTop = 0;

    head.append(h('div', {},
      h('div', { class: 'section-title', style: 'margin:0 0 4px' }, building ? (unitView ? 'Unit' : `Whole building · ${np} parcels`) : 'Parcel'),
      h('h1', {}, addr ?? 'Loading…'),
      h('div', { class: 'meta' },
        city && i !== undefined && city.sites.cls[i] ? h('span', { class: 'tag blue' }, city.sites.cls[i]!) : null,
        city && i !== undefined && city.sites.use[i] ? h('span', { class: 'tag' }, city.sites.use[i]!) : null)));
    if (building) {
      head.append(h('div', { class: 'seg two', role: 'group', 'aria-label': 'Building or unit', style: 'min-width:260px' },
        h('button', { type: 'button', 'aria-pressed': String(!unitView), onclick: () => ctx.store.set({ selection: { ...sel, parcelId: null } }) }, 'Whole building'),
        h('button', { type: 'button', 'aria-pressed': String(unitView), onclick: async () => {
          if (unitView) return;
          const d = await ctx.details.site(sel.siteId);
          ctx.store.set({ selection: { ...sel, parcelId: d.parcels[0]?.parcel_id ?? null } });
        } }, 'Unit')));
    }

    const figures = card('Key figures', null, h('div', { class: 'skeleton', style: 'height:120px' }));
    const mapCard = card('Neighborhood', null, mapBox, h('p', { class: 'minimap-cap' }, 'Click a nearby parcel to switch to it. ', h('span', { style: 'opacity:.75' }, '© OpenStreetMap contributors, OpenFreeMap')));
    const propCard = card('Property', null, h('div', { class: 'skeleton' }));
    side.append(figures, mapCard, propCard);

    const chartsCard = card('Taxes and value over time', 'From the tax roll, by tax year.', h('div', { class: 'skeleton', style: 'height:220px' }));
    const sourceCard = card('Taxes by source', null, h('div', { class: 'skeleton', style: 'height:240px' }));
    const nearbyCard = card('Compared with nearby parcels', 'Parcels within about a quarter mile, against the whole city.', h('div', { class: 'skeleton', style: 'height:100px' }));
    main.append(chartsCard, sourceCard, nearbyCard);
    const unitsCard = building ? card('Units in this building', null, h('div', { class: 'skeleton', style: 'height:160px' })) : null;
    if (unitsCard) main.append(unitsCard);

    // Small map: centered once the parcel's location is known.
    const lotSqft = city && i !== undefined ? city.sites.lotSize[i]! : NaN;
    ctx.details.site(sel.siteId).then((d) => {
      if (my !== token) return;
      if (unitView) {
        const u = d.parcels.find((p) => p.parcel_id === sel.parcelId);
        if (u) head.querySelector('h1')?.append(h('span', { class: 'unit-label' }, ` · ${unitLabel(u)}`));
      }
      const anchor = d.parcels.find((p) => p.x != null && p.y != null);
      const center = anchor ? toLngLat(anchor.x!, anchor.y!) : null;
      if (center) {
        const m = ensureMini(mapBox, center);
        if (m) {
          // Not gated on loaded(): right after a neighbor click tiles are still
          // loading, and the highlight must move now. paintMini() checks the source.
          paintMini();
          const target = { center, zoom: frameZoom(lotSqft, mapBox.clientWidth) };
          if (prefersReducedMotion()) m.jumpTo(target); else m.easeTo({ ...target, duration: 600 });
        }
      }
      fill(d, sel, unitView, { figures, propCard, chartsCard, sourceCard, nearbyCard, unitsCard }, my);
    }).catch((err) => {
      console.error(err);
      if (my === token) figures.replaceChildren(h('h3', {}, 'Key figures'), h('p', { class: 'sub' }, 'Could not load this parcel.'));
    });
  }

  interface Cards { figures: HTMLElement; propCard: HTMLElement; chartsCard: HTMLElement; sourceCard: HTMLElement; nearbyCard: HTMLElement; unitsCard: HTMLElement | null }

  function fill(d: SiteDetail, sel: SiteSel, unitView: boolean, c: Cards, my: number) {
    const city = ctx.city();
    const i = city?.index.get(sel.siteId);
    const ps = d.parcels;
    const unit = unitView ? ps.find((p) => p.parcel_id === sel.parcelId) ?? ps[0]! : null;
    const one = unit ?? (ps.length === 1 ? ps[0]! : null);
    const yo = one ? d.yoy.get(one.parcel_id) : undefined;

    // Key figures
    const totalValue = one ? one.total_value : sumField(ps, 'total_value');
    const landValue = one ? one.land_value : sumField(ps, 'land_value');
    const imprValue = one ? one.improvement_value : sumField(ps, 'improvement_value');
    const netTaxes = one ? one.net_taxes : sumField(ps, 'net_taxes');
    let taxDelta = changeDelta(yo?.net_taxes_pct_change);
    if (!one) {
      const prev = ps.reduce((a, p) => a + (d.yoy.get(p.parcel_id)?.prev_net_taxes ?? 0), 0);
      if (prev > 0 && netTaxes != null) taxDelta = changeDelta(netTaxes / prev - 1);
    }
    c.figures.replaceChildren(h('h3', {}, 'Key figures'),
      h('p', { class: 'sub' }, `${ctx.year() ?? ''} assessment${!one ? ', summed over all units' : ''}`),
      statGrid([
        ['Assessed value', compactCurrency(totalValue), one ? changeDelta(yo?.total_value_pct_change) : undefined],
        ['Net taxes', currency(netTaxes), taxDelta],
        ['Land value', compactCurrency(landValue), one ? changeDelta(yo?.land_value_pct_change) : undefined],
        ['Improvements', compactCurrency(imprValue)],
      ]));
    // Land efficiency: the unit's own when it has land value, otherwise the site's (labeled).
    const eff = h('dl', { class: 'kv' });
    const useSite = !one || !(one.land_value && one.land_value > 0) || ps.length > 1;
    for (const m of METRICS) {
      if (m.aggregateOnly) continue;
      let v: number | null = null;
      if (useSite && city && i !== undefined) v = city.taxed[i] ? city.metricValues(m.key)![i]! : null;
      else if (one) v = one[METRIC_VALUE_FIELD[m.key] as keyof ParcelDetail] as number | null;
      eff.append(h('dt', {}, m.label, unitView && useSite ? h('small', {}, ' (site)') : ''), h('dd', {}, formatValue(v, m.format, m.decimals)));
    }
    const landShare = one && !useSite ? one.land_share : (totalValue ? (landValue ?? 0) / totalValue : null);
    eff.append(h('dt', {}, 'Land share of value', unitView && useSite ? h('small', {}, ' (site)') : ''), h('dd', {}, landShare != null ? percent(landShare) : '—'));
    eff.append(h('dt', {}, 'Lot size'), h('dd', {}, fmtArea(one && !useSite ? one.lot_size : city && i !== undefined ? city.sites.lotSize[i] : null)));
    c.figures.append(h('h3', { class: 'block' }, 'Land efficiency'), eff);

    // Property details
    const kv = h('dl', { class: 'kv' });
    const row = (k: string, v: string | null | undefined) => { if (v && v !== '—') kv.append(h('dt', {}, k), h('dd', {}, v)); };
    const p = one ?? ps[0];
    if (one) {
      row('Parcel ID', one.parcel_id);
      row('Year built', one.year_built ? String(one.year_built) : null);
      row('Home style', one.home_style);
      row('Bedrooms', one.bedrooms ? number(one.bedrooms) : null);
      const baths = (one.full_baths ?? 0) + 0.5 * (one.half_baths ?? 0);
      row('Bathrooms', baths ? number(baths, baths % 1 ? 1 : 0) : null);
      row('Living area', one.living_area ? fmtArea(one.living_area) : null);
      row('Dwelling units', one.dwelling_units ? number(one.dwelling_units) : null);
    } else {
      row('Site ID', sel.siteId);
      row('Parcels', number(ps.length));
      row('Dwelling units', number(sumField(ps, 'dwelling_units')));
      row('Living area', fmtArea(sumField(ps, 'living_area')));
      const years = ps.map((x) => x.year_built).filter((x): x is number => !!x);
      if (years.length) row('Year built', String(Math.min(...years)));
    }
    row('Zoning', [...new Set(ps.map((x) => (one ? one.zoning : x.zoning)).filter(Boolean))].join(', '));
    const tags = h('div', { class: 'meta', style: 'display:flex;gap:4px;flex-wrap:wrap;margin-top:8px' });
    if (p?.is_buildable_vacant) tags.append(h('span', { class: 'tag gold' }, vacantLabel(p.vacant_context) ?? 'Buildable vacant lot'));
    if (yo?.zoning_changed) tags.append(h('span', { class: 'tag gold' }, `Rezoned${yo.zoning_codes_added.length ? `: +${yo.zoning_codes_added.join(', ')}` : ''}`));
    if (yo?.use_changed) tags.append(h('span', { class: 'tag' }, `Use changed from ${yo.prev_property_use ?? '—'}`));
    if (yo?.is_newly_platted) tags.append(h('span', { class: 'tag' }, 'Newly platted'));
    c.propCard.replaceChildren(h('h3', {}, 'Property'), tags, kv);

    // History charts
    const ids = one ? [one.parcel_id] : ps.map((x) => x.parcel_id);
    ctx.details.history(ids).then(async (hist) => {
      if (my !== token) return;
      const data = withAssessmentYear(hist, one ? [one] : ps, ctx.year());
      await renderCharts(data, c, !one ? ps.length : 1);
    }).catch((err) => {
      console.error(err);
      if (my === token) c.chartsCard.replaceChildren(h('h3', {}, 'Taxes and value over time'), h('p', { class: 'sub' }, 'Could not load tax history.'));
    });

    // Nearby comparison
    if (p?.x != null && p?.y != null && city && i !== undefined) {
      ctx.details.nearby(sel.siteId, p.x, p.y).then((ids2) => {
        if (my !== token) return;
        renderNearby(c.nearbyCard, city, i, ids2);
      }).catch((err) => {
        console.error(err);
        if (my === token) c.nearbyCard.replaceChildren(h('h3', {}, 'Compared with nearby parcels'), h('p', { class: 'sub' }, 'Could not load nearby parcels.'));
      });
    }

    if (c.unitsCard) renderUnits(c.unitsCard, d, sel);
  }

  function withAssessmentYear(hist: TaxYear[], ps: ParcelDetail[], year: number | null): TaxYear[] {
    // The assessment year can be ahead of the tax roll: add it as values only (no bill yet).
    const maxTax = hist.length ? Math.max(...hist.map((x) => x.tax_year)) : -Infinity;
    if (year == null || year <= maxTax) return hist;
    return [...hist, {
      tax_year: year,
      total_assessed_value: sumField(ps, 'total_value'),
      land: sumField(ps, 'land_value'),
      improvement: sumField(ps, 'improvement_value'),
      net_tax: null, city_tax: null, county_tax: null, school_tax: null, matc_tax: null, effective_rate: null,
      parcels: ps.length, assessmentOnly: true,
    }];
  }

  async function renderCharts(data: TaxYear[], c: Cards, units: number) {
    const charts = await import('./charts');
    const billed = data.filter((d) => !d.assessmentOnly);
    const title = 'Taxes and value over time';
    if (billed.length < 2 && data.length < 2) {
      c.chartsCard.replaceChildren(h('h3', {}, title), h('p', { class: 'sub' }, 'At least two years of history are needed to show trends.'));
      c.sourceCard.replaceChildren(h('h3', {}, 'Taxes by source'), h('p', { class: 'sub' }, 'No tax bills on record.'));
      return;
    }
    const grid = h('div', { class: 'charts' });
    const sub = units > 1 ? `Summed over ${units} units, by tax year.` : 'From the tax roll, by tax year.';
    c.chartsCard.replaceChildren(h('h3', {}, title), h('p', { class: 'sub' }, sub), grid);
    const lastYear = data[data.length - 1];
    if (lastYear?.assessmentOnly) c.chartsCard.append(h('p', { class: 'sub', style: 'margin:8px 0 0' }, `${lastYear.tax_year} shows the new assessment only; its tax bill isn't on the roll yet.`));
    const keyRow = (items: Array<[string, string]>) => h('div', { class: 'keys', style: 'display:flex;gap:10px;font-size:11.5px;color:var(--ink-3);margin:2px 0 4px' },
      ...items.map(([c2, l]) => h('span', {}, h('i', { style: `display:inline-block;width:14px;height:2px;background:${c2};vertical-align:3px;margin-right:4px;border-radius:1px` }), l)));
    const panel = (t: string, node: Node, extra?: Node) => h('div', { class: 'chart-panel' }, h('div', { style: 'font-weight:600;font-size:13px' }, t), extra ?? null, node);

    // Panel width follows the CSS grid (auto-fit, min 320px, 18px gap) so charts fill the card.
    const drawTrends = () => {
      const W = grid.clientWidth;
      const gap = 18;
      const cols = Math.max(1, Math.min(3, Math.floor((W + gap) / (320 + gap))));
      const w = Math.max(240, Math.floor((W - gap * (cols - 1)) / cols));
      // Two columns would leave a hole: the third chart takes the full row instead.
      const wide = cols === 2;
      const value = panel('Assessed value', charts.assessedValueChart(data, wide ? W : w), keyRow([['#1f77b4', 'Total'], ['#2ca02c', 'Land'], ['#ff7f0e', 'Improvement']]));
      if (wide) value.style.gridColumn = '1 / -1';
      grid.replaceChildren(
        panel('Effective tax rate', charts.effectiveRateChart(data, w)),
        panel('Net taxes', charts.netTaxChart(data, w)),
        value,
      );
    };

    const renderSource = () => {
      const box = h('div', {});
      const seg = h('div', { class: 'seg two', role: 'group', 'aria-label': 'Group bars by', style: 'max-width:340px;margin:4px 0 8px' },
        h('button', { type: 'button', 'aria-pressed': String(sourceGroup === 'source'), onclick: () => { sourceGroup = 'source'; renderSource(); } }, 'By source'),
        h('button', { type: 'button', 'aria-pressed': String(sourceGroup === 'year'), onclick: () => { sourceGroup = 'year'; renderSource(); } }, 'By year'));
      const legend = h('div', { class: 'keys', style: 'display:flex;gap:12px;font-size:11.5px;color:var(--ink-3);flex-wrap:wrap' },
        ...['City', 'School', 'County', 'MATC'].map((s) => h('span', {}, h('i', { style: `display:inline-block;width:10px;height:10px;border-radius:3px;background:${TAX_SOURCE_COLORS[s]};margin-right:5px;vertical-align:-1px` }), s)),
        sourceGroup === 'source' && billed.length ? h('span', {}, `Bars run ${billed[0]!.tax_year}–${billed[billed.length - 1]!.tax_year}, darker = more recent`) : null);
      const width = Math.max(320, c.sourceCard.clientWidth - 32);
      box.append(seg, legend, charts.taxSourceChart(data, width, sourceGroup));
      c.sourceCard.replaceChildren(h('h3', {}, 'Taxes by source'), h('p', { class: 'sub' }, 'City, school district, county and Madison College (MATC) shares of each bill.'), box);
    };
    drawTrends();
    renderSource();

    // Redraw when the card's width changes meaningfully (window resize, sidebar breakpoint).
    chartsRO?.disconnect();
    let lastW = c.chartsCard.clientWidth;
    let pending = 0;
    chartsRO = new ResizeObserver(() => {
      const w = c.chartsCard.clientWidth;
      if (!w || Math.abs(w - lastW) < 24) return;
      lastW = w;
      clearTimeout(pending);
      pending = window.setTimeout(() => { drawTrends(); renderSource(); }, 120);
    });
    chartsRO.observe(c.chartsCard);
  }

  function renderNearby(cardEl: HTMLElement, city: City, i: number, ids: string[]) {
    const idx = ids.map((s) => city.index.get(s)).filter((x): x is number => x !== undefined && city.taxed[x] === 1);
    const median = (xs: number[]) => {
      const a = xs.filter(Number.isFinite).sort((x, y) => x - y);
      return a.length ? a[Math.floor(a.length / 2)]! : null;
    };
    const rows = h('div', { style: 'display:grid;gap:14px' });
    for (const m of METRICS) {
      if (m.aggregateOnly) continue;
      const vals = city.metricValues(m.key)!;
      const mine = city.taxed[i] ? vals[i]! : NaN;
      const near = idx.map((j) => vals[j]!).filter(Number.isFinite);
      const below = near.filter((v) => v <= mine).length;
      const pNear = Number.isFinite(mine) && near.length ? below / near.length : null;
      const pCity = city.percentileOf(m.key, mine);
      rows.append(h('div', {},
        h('div', { style: 'display:flex;justify-content:space-between;gap:8px;font-size:13px' },
          h('b', { style: 'font-weight:600' }, m.label),
          h('span', {}, formatValue(Number.isFinite(mine) ? mine : null, m.format, m.decimals))),
        h('div', { class: 'pct-bar', title: 'Position among nearby parcels' }, pNear != null ? h('i', { style: `left:${(pNear * 100).toFixed(1)}%` }) : null),
        h('div', { style: 'display:flex;justify-content:space-between;font-size:12px;color:var(--ink-3);margin-top:4px' },
          h('span', {}, pNear != null ? `${Math.round(pNear * 100)}th percentile nearby · ${rankPhrase(pCity).toLowerCase()} citywide` : 'No comparable value'),
          h('span', {}, `Nearby median ${formatValue(median(near), m.format, m.decimals)}`))));
    }
    cardEl.replaceChildren(h('h3', {}, 'Compared with nearby parcels'),
      h('p', { class: 'sub' }, `${idx.length.toLocaleString()} taxed parcels within about a quarter mile.`), rows);
  }

  function renderUnits(cardEl: HTMLElement, d: SiteDetail, sel: SiteSel) {
    const rows = d.parcels.map((p) => {
      const y = d.yoy.get(p.parcel_id);
      return { p, unit: unitLabel(p), use: p.property_use ?? '', value: p.total_value ?? NaN, taxes: p.net_taxes ?? NaN, change: y?.net_taxes_pct_change ?? NaN };
    });
    const keyOf = (r: (typeof rows)[number]) => r[unitSort.key as keyof typeof r] as string | number;
    rows.sort((a, b) => {
      const x = keyOf(a), y = keyOf(b);
      const c = typeof x === 'number' && typeof y === 'number'
        ? (Number.isNaN(x) ? 1 : Number.isNaN(y) ? -1 : x - y)
        : String(x).localeCompare(String(y), 'en', { numeric: true });
      return c * unitSort.dir;
    });
    const th = (key: string, label: string) => h('th', { scope: 'col', 'aria-sort': unitSort.key === key ? (unitSort.dir === 1 ? 'ascending' : 'descending') : 'none',
      onclick: () => { unitSort = { key, dir: unitSort.key === key ? (unitSort.dir === 1 ? -1 : 1) : 1 }; renderUnits(cardEl, d, sel); } },
      label, unitSort.key === key ? (unitSort.dir === 1 ? ' ▲' : ' ▼') : '');
    const table = h('table', { class: 'units-table' },
      h('thead', {}, h('tr', {}, th('unit', 'Unit'), th('use', 'Use'), th('value', 'Assessed'), th('taxes', 'Net taxes'), th('change', 'Tax change'))),
      h('tbody', {}, ...rows.map((r) => {
        const tr = h('tr', { tabindex: '0', 'aria-selected': String(r.p.parcel_id === sel.parcelId),
          style: r.p.parcel_id === sel.parcelId ? 'background:var(--lake-50)' : '' },
        h('td', {}, r.unit), h('td', {}, r.use), h('td', {}, compactCurrency(r.p.total_value)),
        h('td', {}, currency(r.p.net_taxes)), h('td', {}, Number.isFinite(r.change) ? signedPercent(r.change) : '—'));
        const go = () => ctx.store.set({ selection: { ...sel, parcelId: r.p.parcel_id } });
        tr.addEventListener('click', go);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        return tr;
      })));
    cardEl.replaceChildren(h('h3', {}, 'Units in this building'),
      h('p', { class: 'sub' }, `${rows.length} parcels share this site. Click a unit to open it.`),
      h('div', { class: 'units-scroll' }, table));
  }

  ctx.store.subscribe((s, p) => {
    if (s.full !== p.full || (s.full && s.selection !== p.selection)) render(s);
    else if (s.full && s.metric !== p.metric) paintMini();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ctx.store.get().full) back();
  });
  render(ctx.store.get());
  return {
    cityReady: () => { paintMini(); if (ctx.store.get().full) render(ctx.store.get()); },
    /** For QA: the small map, once created. */
    minimap: () => mini,
  };
}

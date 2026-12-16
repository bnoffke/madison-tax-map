// Compare: pin two features side by side, or build two groups (click or
// shift-drag a box) and compare their aggregates. Math ported from
// components/maplibre_parcel_map.py calculateGroupAggregate.
import type { Map as MlMap } from 'maplibre-gl';
import { COMPARISON_METRICS, type FeatureValues } from '../config/metrics';
import { AREA_OVERLAYS, OVERLAY_LABELS, type AreaOverlay, type OverlayId } from '../config/overlays';
import { GROUP_COLORS } from '../config/palette';
import type { Areas } from '../app/areas';
import type { City } from '../app/city';
import type { ComparePick, CompareState, Store } from '../state/store';
import { h } from './dom';
import { formatDelta, formatValue } from './format';

export const EMPTY_COMPARE: CompareState = { mode: 'pair', pair: [], group1: [], group2: [], active: 'group1', open: false };

const nz = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function siteValues(city: City, id: string): FeatureValues | null {
  const i = city.index.get(id);
  if (i === undefined) return null;
  const s = city.sites;
  const fin = (v: number) => (Number.isFinite(v) ? v : null);
  const taxed = city.taxed[i] === 1;
  return {
    total_value: fin(s.totalValue[i]!), land_value: fin(s.landValue[i]!), improvement_value: fin(s.imprValue[i]!),
    lot_size: fin(s.lotSize[i]!), net_taxes: fin(s.netTaxes[i]!),
    net_taxes_per_sqft: taxed ? fin(s.nt[i]!) : null, land_value_per_sqft: taxed ? fin(s.lv[i]!) : null,
    alignment_index: taxed ? fin(s.ai[i]!) : null,
    taxes_per_city_street_sqft: null, vehicle_surface_per_du: null, people_to_vehicle_ratio_pct: null,
    total_people_surface: null, total_vehicle_surface: null, total_dwelling_units: fin(s.dwellingUnits[i]!),
  };
}

export function areaValues(areas: Areas, overlay: AreaOverlay, name: string): FeatureValues | null {
  const a = areas.find(overlay, name);
  if (!a) return null;
  return {
    total_value: a.total_value, land_value: a.land_value, improvement_value: a.improvement_value,
    lot_size: a.lot_size, net_taxes: a.net_taxes,
    net_taxes_per_sqft: a.net_taxes_per_sqft, land_value_per_sqft: a.land_value_per_sqft, alignment_index: a.alignment_index,
    taxes_per_city_street_sqft: a.taxes_per_city_street_sqft, vehicle_surface_per_du: a.vehicle_surface_per_du,
    people_to_vehicle_ratio_pct: a.people_to_vehicle_ratio_pct, total_people_surface: a.total_people_surface,
    total_vehicle_surface: a.total_vehicle_surface, total_dwelling_units: a.total_dwelling_units,
  };
}

export interface GroupAggregate extends FeatureValues { count: number }

/**
 * Sums, then derives ratios from the sums. The alignment index is the
 * land-value-weighted mean; surface metrics come from summed components.
 * Taxes per city street sq ft needs street area, which we don't have per
 * feature, so it stays null (the Streamlit app didn't aggregate it either).
 */
export function aggregate(features: FeatureValues[]): GroupAggregate | null {
  if (!features.length) return null;
  const sum = (k: keyof FeatureValues) => features.reduce((a, f) => a + nz(f[k]), 0);
  const total_value = sum('total_value');
  const land_value = sum('land_value');
  const lot_size = sum('lot_size');
  const net_taxes = sum('net_taxes');
  const people = sum('total_people_surface');
  const vehicle = sum('total_vehicle_surface');
  const du = sum('total_dwelling_units');
  const weightedAi = features.reduce((a, f) => a + nz(f.alignment_index) * nz(f.land_value), 0);
  return {
    count: features.length,
    total_value, land_value, improvement_value: sum('improvement_value'), lot_size, net_taxes,
    net_taxes_per_sqft: lot_size > 0 ? net_taxes / lot_size : 0,
    land_value_per_sqft: lot_size > 0 ? land_value / lot_size : 0,
    alignment_index: land_value > 0 ? weightedAi / land_value : 0,
    taxes_per_city_street_sqft: null,
    vehicle_surface_per_du: du > 0 ? vehicle / du : 0,
    people_to_vehicle_ratio_pct: vehicle > 0 ? (people / vehicle) * 100 : 0,
    total_people_surface: people, total_vehicle_surface: vehicle, total_dwelling_units: du,
  };
}

export interface CompareContext {
  store: Store;
  map: MlMap;
  city(): City | null;
  areas: Areas;
  /** Overlay whose features clicks currently hit. */
  active(): 'sites' | AreaOverlay;
  setGroupState(items: Array<{ overlay: 'sites' | AreaOverlay; id: string; grp: 0 | 1 | 2 }>): void;
}

const overlayOf = (a: 'sites' | AreaOverlay): OverlayId => (a === 'sites' ? 'parcels' : a);

export function mountCompare(tray: HTMLElement, sheet: HTMLElement, ctx: CompareContext) {
  let message: { text: string; warn: boolean } | null = null;

  const set = (patch: Partial<CompareState>) => {
    const c = ctx.store.get().compare ?? EMPTY_COMPARE;
    ctx.store.set({ compare: { ...c, ...patch } });
  };

  function label(p: ComparePick): string {
    if (p.overlay === 'parcels') {
      const city = ctx.city();
      const i = city?.index.get(p.id);
      return (i !== undefined && city?.sites.addr[i]) || p.id;
    }
    return p.id;
  }

  function values(p: ComparePick): FeatureValues | null {
    if (p.overlay === 'parcels') {
      const c = ctx.city();
      return c ? siteValues(c, p.id) : null;
    }
    return areaValues(ctx.areas, p.overlay, p.id);
  }

  function existingOverlay(c: CompareState): OverlayId | null {
    return (c.pair[0] ?? c.group1[0] ?? c.group2[0])?.overlay ?? null;
  }

  /** Add or remove a feature. Returns false when it was rejected. */
  function toggle(pick: ComparePick): boolean {
    const c = ctx.store.get().compare ?? EMPTY_COMPARE;
    const existing = existingOverlay(c);
    if (existing && existing !== pick.overlay) {
      message = { text: `You're comparing ${OVERLAY_LABELS[existing].toLowerCase()}. Clear to compare ${OVERLAY_LABELS[pick.overlay].toLowerCase()} instead.`, warn: true };
      set({});
      return false;
    }
    message = null;
    const same = (x: ComparePick) => x.overlay === pick.overlay && x.id === pick.id;
    if (c.mode === 'pair') {
      if (c.pair.some(same)) set({ pair: c.pair.filter((x) => !same(x)) });
      else set({ pair: [...c.pair, pick].slice(-2) });
      return true;
    }
    const g = c.active ?? 'group1';
    const other = g === 'group1' ? 'group2' : 'group1';
    if (c[other].some(same)) {
      message = { text: `Already in ${other === 'group1' ? 'Group 1' : 'Group 2'}.`, warn: true };
      set({});
      return false;
    }
    set({ [g]: c[g].some(same) ? c[g].filter((x) => !same(x)) : [...c[g], pick] } as Partial<CompareState>);
    return true;
  }

  function addMany(picks: ComparePick[]) {
    const c = ctx.store.get().compare ?? EMPTY_COMPARE;
    if (c.mode !== 'group' || !picks.length) return;
    const existing = existingOverlay(c);
    if (existing && existing !== picks[0]!.overlay) { toggle(picks[0]!); return; }
    const g = c.active ?? 'group1';
    const other = new Set(c[g === 'group1' ? 'group2' : 'group1'].map((x) => x.id));
    const have = new Set(c[g].map((x) => x.id));
    const add = picks.filter((p) => !have.has(p.id) && !other.has(p.id));
    message = { text: `Added ${add.length.toLocaleString()} to ${g === 'group1' ? 'Group 1' : 'Group 2'}.`, warn: false };
    set({ [g]: [...c[g], ...add] } as Partial<CompareState>);
  }

  // ---- box select (shift-drag) in group mode ---------------------------------
  const canvas = ctx.map.getCanvasContainer();
  let start: { x: number; y: number } | null = null;
  let box: HTMLElement | null = null;
  const pos = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener('mousedown', (e) => {
    const c = ctx.store.get().compare;
    if (!c || c.mode !== 'group' || !e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.map.dragPan.disable();
    start = pos(e);
    box = h('div', { style: 'position:absolute;border:2px solid #0e3b5c;background:rgba(102,204,255,0.18);pointer-events:none;z-index:5;border-radius:3px' });
    canvas.append(box);
    const move = (ev: MouseEvent) => {
      if (!start || !box) return;
      const p = pos(ev);
      Object.assign(box.style, {
        left: `${Math.min(p.x, start.x)}px`, top: `${Math.min(p.y, start.y)}px`,
        width: `${Math.abs(p.x - start.x)}px`, height: `${Math.abs(p.y - start.y)}px`,
      });
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      ctx.map.dragPan.enable();
      const p = pos(ev);
      box?.remove();
      box = null;
      if (start && Math.abs(p.x - start.x) > 4 && Math.abs(p.y - start.y) > 4) {
        const a = ctx.active();
        const layer = a === 'sites' ? 'sites-fill' : 'areas-fill';
        const feats = ctx.map.queryRenderedFeatures([[start.x, start.y], [p.x, p.y]], { layers: [layer] });
        const ids = [...new Set(feats.map((f) => String(f.id)).filter((x) => x !== 'undefined'))];
        const city = ctx.city();
        const keep = a === 'sites' && city ? ids.filter((id) => { const i = city.index.get(id); return i !== undefined && city.out[i] === 0; }) : ids;
        addMany(keep.map((id) => ({ overlay: overlayOf(a), id })));
      }
      start = null;
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }, true);

  // ---- rendering --------------------------------------------------------------
  function slot(text: string, cls: string, title?: string) {
    return h('div', { class: `slot ${cls}`, title: title ?? text }, text);
  }

  function renderTray(c: CompareState | null) {
    tray.classList.toggle('hidden', !c);
    if (!c) { tray.replaceChildren(); return; }
    const seg = h('div', { class: 'seg two', role: 'group', 'aria-label': 'Compare mode', style: 'width:170px;flex:none' },
      h('button', { type: 'button', 'aria-pressed': String(c.mode === 'pair'), onclick: () => { message = null; set({ ...EMPTY_COMPARE, mode: 'pair' }); } }, 'Pair'),
      h('button', { type: 'button', 'aria-pressed': String(c.mode === 'group'), onclick: () => { message = null; set({ ...EMPTY_COMPARE, mode: 'group' }); } }, 'Groups'));
    const slots = h('div', { class: 'slots' });
    const actions = h('div', { style: 'display:flex;gap:6px' });
    let hintText: string;
    if (c.mode === 'pair') {
      [0, 1].forEach((k) => {
        const p = c.pair[k];
        const sw = k === 0 ? GROUP_COLORS.group1 : GROUP_COLORS.group2;
        slots.append(p ? h('div', { class: `slot filled ${k === 0 ? 'g1' : 'g2'}`, title: label(p) },
          h('span', { style: `display:inline-block;width:8px;height:8px;border-radius:50%;background:${sw};margin-right:6px;box-shadow:0 0 0 1px rgba(0,0,0,0.2)` }), label(p))
          : slot(k === 0 ? 'Click a parcel or area…' : '…and another', ''));
      });
      actions.append(h('button', { class: 'btn primary', type: 'button', disabled: c.pair.length < 1, onclick: () => set({ open: true }) }, 'Compare'));
      hintText = 'Click features on the map to pin up to two. A third replaces the oldest.';
    } else {
      (['group1', 'group2'] as const).forEach((g, k) => {
        const n = c[g].length;
        const unit = n === 1 ? 'feature' : 'features';
        slots.append(h('div', { class: `slot ${n ? 'filled' : ''} ${k === 0 ? 'g1' : 'g2'} ${c.active === g ? 'active' : ''}`,
          title: `Group ${k + 1}: ${n.toLocaleString()} ${unit}${c.active === g ? ', adding' : ''}` },
          h('b', {}, `Group ${k + 1}`), ` · ${n.toLocaleString()}`));
      });
      if (c.active === 'group1') {
        actions.append(h('button', { class: 'btn primary', type: 'button', disabled: !c.group1.length, onclick: () => { message = null; set({ active: 'group2' }); } }, 'Next: Group 2'));
      } else if (c.active === 'group2') {
        actions.append(h('button', { class: 'btn primary', type: 'button', disabled: !c.group2.length, onclick: () => { message = null; set({ active: null, open: true }); } }, 'Compare groups'));
      } else {
        actions.append(h('button', { class: 'btn primary', type: 'button', onclick: () => set({ open: true }) }, 'Compare groups'));
      }
      hintText = 'Click features to add them, or hold Shift and drag a box to add many.';
    }
    actions.append(
      h('button', { class: 'btn', type: 'button', onclick: () => { message = null; set({ ...EMPTY_COMPARE, mode: c.mode }); } }, 'Clear'),
      h('button', { class: 'btn ghost', type: 'button', 'aria-label': 'Exit compare', onclick: () => ctx.store.set({ compare: null }) }, '×'));
    tray.replaceChildren(
      h('div', { class: 'tray-row' }, seg, slots, actions),
      h('div', { class: `msg ${message?.warn ? 'warn' : ''}` }, message?.text ?? hintText));
  }

  function renderSheet(c: CompareState | null) {
    if (!c?.open) { sheet.hidden = true; sheet.replaceChildren(); return; }
    const overlay = existingOverlay(c);
    const parcels = overlay === 'parcels';
    const metrics = COMPARISON_METRICS.filter((m) => !(parcels && m.aggregateOnly));
    let cols: Array<{ name: string; color: string; v: FeatureValues | null }>;
    let lists: Array<[string, ComparePick[]]> = [];
    if (c.mode === 'pair') {
      cols = c.pair.map((p, k) => ({ name: label(p), color: k === 0 ? GROUP_COLORS.group1 : GROUP_COLORS.group2, v: values(p) }));
    } else {
      const agg = (ps: ComparePick[]) => aggregate(ps.map(values).filter((x): x is FeatureValues => !!x));
      cols = [
        { name: `Group 1 (n=${c.group1.length.toLocaleString()})`, color: GROUP_COLORS.group1, v: agg(c.group1) },
        { name: `Group 2 (n=${c.group2.length.toLocaleString()})`, color: GROUP_COLORS.group2, v: agg(c.group2) },
      ];
      lists = [['Group 1', c.group1], ['Group 2', c.group2]];
    }
    const two = cols.length === 2;
    const table = h('table', { class: 'compare' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Measure'),
        ...cols.map((cc) => h('th', {}, h('span', { style: `display:inline-block;width:9px;height:9px;border-radius:50%;background:${cc.color};margin-right:6px;box-shadow:0 0 0 1px rgba(0,0,0,0.25)` }), cc.name)),
        two ? h('th', {}, 'Difference (2 − 1)') : null)),
      h('tbody', {}, ...metrics.map((m) => h('tr', {},
        h('td', {}, m.label),
        ...cols.map((cc) => h('td', {}, formatValue(cc.v?.[m.key] as number | null, m.format, m.decimals))),
        two ? h('td', { class: 'diff' }, formatDelta(cols[0]!.v?.[m.key] as number | null, cols[1]!.v?.[m.key] as number | null, m.format, m.decimals)) : null))));
    const body = h('div', { class: 'sheet-body' }, table);
    if (c.mode === 'group') {
      body.append(h('p', { class: 'legend-sub', style: 'margin-top:10px' },
        'Group values are sums; per-square-foot measures are recomputed from the sums, and the alignment index is weighted by land value.'));
      for (const [name, ps] of lists) {
        const det = h('details', { style: 'margin-top:6px;font-size:13px' }, h('summary', {}, `${name} members (${ps.length.toLocaleString()})`),
          h('p', { style: 'color:var(--ink-2);max-height:120px;overflow:auto' }, ps.slice(0, 400).map(label).join(' · ') + (ps.length > 400 ? ' …' : '')));
        body.append(det);
      }
    }
    const what = overlay ? (overlay === 'parcels' ? 'parcels' : AREA_OVERLAYS[overlay as AreaOverlay].label.toLowerCase()) : '';
    sheet.hidden = false;
    sheet.replaceChildren(
      h('div', { class: 'sheet-head' },
        h('h2', {}, c.mode === 'pair' ? `Comparing ${what}` : `Comparing groups of ${what}`),
        h('button', { class: 'btn small', type: 'button', onclick: () => set({ open: false }) }, 'Back to map'),
        h('button', { class: 'close-btn', style: 'position:static', type: 'button', 'aria-label': 'Close comparison', onclick: () => set({ open: false }) }, '×')),
      body);
  }

  function syncMap(c: CompareState | null) {
    const items: Array<{ overlay: 'sites' | AreaOverlay; id: string; grp: 0 | 1 | 2 }> = [];
    const toOv = (o: OverlayId): 'sites' | AreaOverlay => (o === 'parcels' ? 'sites' : o);
    if (c?.mode === 'pair') c.pair.forEach((p, k) => items.push({ overlay: toOv(p.overlay), id: p.id, grp: (k + 1) as 1 | 2 }));
    if (c?.mode === 'group') {
      c.group1.forEach((p) => items.push({ overlay: toOv(p.overlay), id: p.id, grp: 1 }));
      c.group2.forEach((p) => items.push({ overlay: toOv(p.overlay), id: p.id, grp: 2 }));
    }
    ctx.setGroupState(items);
  }

  ctx.store.subscribe((s, p) => {
    if (s.compare !== p.compare) {
      if (!s.compare) message = null;
      renderTray(s.compare);
      renderSheet(s.compare);
      syncMap(s.compare);
    }
  });

  return {
    toggle,
    start(pick?: ComparePick) {
      if (!ctx.store.get().compare) ctx.store.set({ compare: { ...EMPTY_COMPARE } });
      if (pick) toggle(pick);
    },
    stop() { ctx.store.set({ compare: null }); },
    resync() { syncMap(ctx.store.get().compare); },
  };
}

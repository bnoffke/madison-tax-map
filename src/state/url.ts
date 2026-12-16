// URL <-> state. Keeps the Streamlit app's params (ov, metric, ap, ad, pc, pu) so
// old share links still open the same view. The camera lives in the hash
// (MapLibre's `hash` option), e.g. #map=14/43.07/-89.40.
import { METRIC_BY_COLUMN, METRIC_BY_KEY, METRICS } from '../config/metrics';
import { OVERLAY_MODES, type AreaOverlay, type OverlayMode } from '../config/overlays';
import { initialState, type AppState, type Selection } from './store';

const P = {
  overlay: 'ov',
  area: 'area',
  metric: 'metric',
  ap: 'ap',
  ad: 'ad',
  pc: 'pc',
  pu: 'pu',
  parcel: 'parcel',
  site: 'site',
  district: 'district',
  plan: 'plan',
  view: 'view',
} as const;

const dedupe = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];

export function decode(search: string): Partial<AppState> {
  const q = new URLSearchParams(search);
  const out: Partial<AppState> = {};

  const ov = q.get(P.overlay);
  const mode = OVERLAY_MODES.includes(ov as OverlayMode) ? (ov as OverlayMode) : null;
  if (mode) out.mode = mode;

  const area = q.get(P.area);
  if (area === 'area_plans' || area === 'alder_districts') out.area = area;

  const metric = METRIC_BY_COLUMN[q.get(P.metric) ?? ''];
  if (metric) {
    // Streamlit links never paired parcels with aggregate-only metrics; keep it so.
    out.metric = metric.aggregateOnly && mode === 'parcels' ? METRICS[0]!.key : metric.key;
  }

  const filters = {
    ap: dedupe(q.getAll(P.ap)),
    ad: dedupe(q.getAll(P.ad)),
    pc: q.get(P.pc)?.trim() || null,
    pu: q.get(P.pu)?.trim() || null,
  };
  if (filters.ap.length || filters.ad.length || filters.pc || filters.pu) out.filters = filters;

  let selection: Selection | null = null;
  const site = q.get(P.site);
  const parcel = q.get(P.parcel);
  if (parcel) selection = { kind: 'site', siteId: site ?? '', parcelId: parcel };
  else if (site) selection = { kind: 'site', siteId: site, parcelId: null };
  else if (q.get(P.district)) selection = { kind: 'area', overlay: 'alder_districts', name: q.get(P.district)! };
  else if (q.get(P.plan)) selection = { kind: 'area', overlay: 'area_plans', name: q.get(P.plan)! };
  if (selection) {
    out.selection = selection;
    out.full = q.get(P.view) === 'full';
  }
  return out;
}

export function encode(s: AppState): URLSearchParams {
  const q = new URLSearchParams();
  if (s.mode !== initialState.mode) q.set(P.overlay, s.mode);
  if (s.mode === 'auto' && s.area !== initialState.area) q.set(P.area, s.area);
  q.set(P.metric, METRIC_BY_KEY[s.metric].column);
  for (const v of s.filters.ap) q.append(P.ap, v);
  for (const v of s.filters.ad) q.append(P.ad, v);
  if (s.filters.pc) q.set(P.pc, s.filters.pc);
  if (s.filters.pu) q.set(P.pu, s.filters.pu);
  const sel = s.selection;
  if (sel?.kind === 'site') {
    if (sel.siteId) q.set(P.site, sel.siteId);
    if (sel.parcelId) q.set(P.parcel, sel.parcelId);
  } else if (sel?.kind === 'area') {
    q.set(sel.overlay === 'alder_districts' ? P.district : P.plan, sel.name);
  }
  if (sel && s.full) q.set(P.view, 'full');
  return q;
}

/** Write state into the address bar without a history entry (or with one for view changes). */
export function syncUrl(s: AppState, push = false): void {
  const params = encode(s);
  // Dev: keep the local-assets manifest override across state changes.
  if (import.meta.env.DEV) {
    const m = new URLSearchParams(location.search).get('manifest');
    if (m) params.set('manifest', m);
  }
  const q = params.toString();
  const url = `${location.pathname}${q ? `?${q}` : ''}${location.hash}`;
  if (url === `${location.pathname}${location.search}${location.hash}`) return;
  if (push) history.pushState(null, '', url);
  else history.replaceState(history.state, '', url);
}

export type { AreaOverlay };

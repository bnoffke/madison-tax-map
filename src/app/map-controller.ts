// Connects the store and city data to the main map: paint updates, hover,
// selection highlight and clicks. Everything is incremental.
import type { Map as MlMap, MapMouseEvent, MapGeoJSONFeature } from 'maplibre-gl';
import { METRIC_BY_KEY, SITE_METRIC_KEYS } from '../config/metrics';
import type { AreaOverlay, OverlayMode } from '../config/overlays';
import {
  activeOverlay, applyMode, areaMetricExpression, classColorExpression, setAreaData, siteMetricExpression,
} from '../map/layers';
import type { AppState, Store } from '../state/store';
import type { Areas } from './areas';
import type { City } from './city';

export interface MapController {
  setCity(city: City): void;
  /** Area overlay currently shown in the `areas` source. */
  shownArea(): AreaOverlay;
  onAreasLoaded(overlay: AreaOverlay): void;
  active(): 'sites' | AreaOverlay;
  setGroupState(ids: Array<{ overlay: 'sites' | AreaOverlay; id: string; grp: 0 | 1 | 2 }>): void;
}

export interface MapEvents {
  hover(e: { kind: 'site'; id: string } | { kind: 'area'; overlay: AreaOverlay; name: string } | null, point: { x: number; y: number }): void;
  click(e: { kind: 'site'; id: string; lngLat: [number, number]; bounds: [number, number, number, number] | null } | { kind: 'area'; overlay: AreaOverlay; name: string }, original: MouseEvent): void;
  needAreas(overlay: AreaOverlay): void;
  viewChanged(): void;
}

export function areaFor(s: Pick<AppState, 'mode' | 'area'>): AreaOverlay {
  return s.mode === 'area_plans' || s.mode === 'alder_districts' ? s.mode : s.area;
}

/** `sitesTileMinzoom`: the sites tiles' minzoom (manifest); nothing to draw or pick below it. */
export function createMapController(
  map: MlMap, store: Store, areas: Areas, ev: MapEvents, sitesTileMinzoom: number,
): MapController {
  let city: City | null = null;
  let shown: AreaOverlay | null = null;
  let hovered: { source: string; sourceLayer?: string; id: string } | null = null;
  let selected: { source: string; sourceLayer?: string; id: string } | null = null;
  const groupStates = new Map<string, { source: string; sourceLayer?: string; id: string }>();

  const siteRef = (id: string) => ({ source: 'sites', sourceLayer: 'sites', id });
  const areaRef = (name: string) => ({ source: 'areas', id: name });

  function pushSiteStates(c: City) {
    const s = c.sites;
    performance.mark('states:start');
    for (let i = 0; i < s.n; i++) {
      const st: Record<string, number | boolean> = {};
      for (const k of SITE_METRIC_KEYS) {
        const v = c.metricValues(k)![i]!;
        if (Number.isFinite(v)) st[k] = v;
      }
      if (!c.taxed[i]) st.x = true;
      if (c.out[i]) st.out = true;
      map.setFeatureState(siteRef(s.id[i]!), st);
    }
    performance.mark('states:end');
  }

  function paintSites(st: AppState) {
    if (!city) {
      map.setPaintProperty('sites-fill', 'fill-color', classColorExpression);
      return;
    }
    const key = METRIC_BY_KEY[st.metric].aggregateOnly ? 'nt' : st.metric;
    map.setPaintProperty('sites-fill', 'fill-color', siteMetricExpression(key, city.siteRange(key)));
  }

  function paintAreas(st: AppState) {
    const overlay = areaFor(st);
    const rows = areas.get(overlay);
    if (!rows) {
      ev.needAreas(overlay);
      return;
    }
    if (shown !== overlay) {
      clearSelectionHighlight();
      setAreaData(map, rows);
      shown = overlay;
      highlightSelection(st);
    }
    map.setPaintProperty('areas-fill', 'fill-color', areaMetricExpression(st.metric, areas.range(overlay, st.metric)));
  }

  function updateHint(mode: OverlayMode) {
    const hint = document.getElementById('hint')!;
    const show = mode === 'parcels' && map.getZoom() < sitesTileMinzoom;
    hint.hidden = !show;
    if (show) hint.textContent = 'Zoom in to see parcels';
  }

  function clearSelectionHighlight() {
    if (selected) {
      map.removeFeatureState(selected, 'sel');
      selected = null;
    }
  }

  function highlightSelection(st: AppState) {
    clearSelectionHighlight();
    const sel = st.selection;
    if (!sel) return;
    if (sel.kind === 'site' && sel.siteId) selected = siteRef(sel.siteId);
    else if (sel.kind === 'area' && sel.overlay === shown) selected = areaRef(sel.name);
    if (selected) map.setFeatureState(selected, { sel: true });
  }

  store.subscribe((st, prev) => {
    if (st.mode !== prev.mode || st.metric !== prev.metric) applyMode(map, st.mode, st.metric);
    if (st.metric !== prev.metric || st.filters !== prev.filters) paintSites(st);
    if (st.metric !== prev.metric || st.mode !== prev.mode || st.area !== prev.area) paintAreas(st);
    if (st.mode !== prev.mode) updateHint(st.mode);
    if (st.selection !== prev.selection) highlightSelection(st);
  });

  // ---- hover ---------------------------------------------------------------
  let raf = 0;
  let lastMove: MapMouseEvent | null = null;
  const activeLayer = () => {
    const a = activeOverlay(store.get().mode, store.get().area, store.get().metric, map.getZoom());
    return a === 'sites' ? 'sites-fill' : 'areas-fill';
  };

  function pick(e: MapMouseEvent): MapGeoJSONFeature | undefined {
    const layer = activeLayer();
    if (layer === 'sites-fill' && map.getZoom() < sitesTileMinzoom) return undefined;
    return map.queryRenderedFeatures(e.point, { layers: [layer] })[0];
  }

  function setHover(ref: typeof hovered) {
    if (hovered && (!ref || hovered.id !== ref.id || hovered.source !== ref.source)) {
      map.setFeatureState(hovered, { hover: false });
    }
    if (ref) map.setFeatureState(ref, { hover: true });
    hovered = ref;
  }

  function handleMove() {
    raf = 0;
    const e = lastMove;
    if (!e) return;
    const f = pick(e);
    if (!f || f.id == null) {
      setHover(null);
      map.getCanvas().style.cursor = '';
      ev.hover(null, e.point);
      return;
    }
    map.getCanvas().style.cursor = 'pointer';
    if (f.source === 'sites') {
      const id = String(f.id);
      setHover(siteRef(id));
      ev.hover({ kind: 'site', id }, e.point);
    } else {
      const name = String(f.id);
      setHover(areaRef(name));
      ev.hover({ kind: 'area', overlay: shown!, name }, e.point);
    }
  }

  map.on('mousemove', (e) => {
    lastMove = e;
    if (!raf) raf = requestAnimationFrame(handleMove);
  });
  map.on('mouseout', () => {
    lastMove = null;
    setHover(null);
    ev.hover(null, { x: 0, y: 0 });
  });
  map.on('click', (e) => {
    const f = pick(e);
    if (!f || f.id == null) return;
    if (f.source === 'sites') ev.click({ kind: 'site', id: String(f.id), lngLat: [e.lngLat.lng, e.lngLat.lat], bounds: geomBounds(f.geometry) }, e.originalEvent);
    else ev.click({ kind: 'area', overlay: shown!, name: String(f.id) }, e.originalEvent);
  });
  map.on('movestart', () => {
    setHover(null);
    ev.hover(null, { x: 0, y: 0 });
  });
  map.on('zoomend', () => updateHint(store.get().mode));
  map.on('moveend', () => ev.viewChanged());
  map.on('zoom', () => ev.viewChanged());

  // initial paint
  const s0 = store.get();
  applyMode(map, s0.mode, s0.metric);
  updateHint(s0.mode);

  return {
    setCity(c) {
      city = c;
      pushSiteStates(c);
      const st = store.get();
      paintSites(st);
      paintAreas(st);
      highlightSelection(st);
    },
    shownArea: () => shown ?? areaFor(store.get()),
    onAreasLoaded(overlay) {
      if (overlay === areaFor(store.get())) paintAreas(store.get());
    },
    active: () => activeOverlay(store.get().mode, store.get().area, store.get().metric, map.getZoom()),
    setGroupState(items) {
      const next = new Map<string, { source: string; sourceLayer?: string; id: string }>();
      for (const it of items) {
        const ref = it.overlay === 'sites' ? siteRef(it.id) : areaRef(it.id);
        if (it.overlay !== 'sites' && it.overlay !== shown) continue;
        next.set(`${ref.source}:${ref.id}`, ref);
        map.setFeatureState(ref, { grp: it.grp });
      }
      for (const [k, ref] of groupStates) if (!next.has(k)) map.removeFeatureState(ref, 'grp');
      groupStates.clear();
      for (const [k, v] of next) groupStates.set(k, v);
    },
  };
}

/** [w, s, e, n] of a (tile-clipped) feature geometry. */
export function geomBounds(g: GeoJSON.Geometry): [number, number, number, number] | null {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as [number, number];
      if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  if ('coordinates' in g) walk(g.coordinates);
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

/** Recompute out-flags and push only the changed features. */
export function pushFilterStates(map: MlMap, city: City, changed: number[]): void {
  for (const i of changed) {
    map.setFeatureState({ source: 'sites', sourceLayer: 'sites', id: city.sites.id[i]! }, { out: city.out[i] === 1 });
  }
}

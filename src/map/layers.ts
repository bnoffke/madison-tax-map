// Map construction, sources and layers. All recoloring goes through paint
// expressions on feature-state / properties, never per-feature loops.
import {
  Map as MaplibreMap, addProtocol, setWorkerUrl,
  type ExpressionSpecification, type GeoJSONSource, type Map as MlMap, type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
// The worker is self-contained; pointing at it explicitly works in Vite dev and build.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import basemap from './basemap.json';
import { METRIC_BY_KEY, type MetricKey } from '../config/metrics';
import {
  FADE_END, FADE_START, MADISON_BOUNDS, MADISON_CENTER, SITES_MINZOOM,
  type AreaOverlay, type OverlayMode,
} from '../config/overlays';
import {
  CLASS_COLOR_AG, CLASS_COLOR_OTHER, CLASS_COLORS, GROUP_COLORS, SELECT_CASING, SELECT_HALO,
} from '../config/palette';
import type { AreaRow } from '../data/queries';
import { fillExpression, type Range } from './color-scale';

let protocolAdded = false;
export function ensureProtocol(): void {
  if (protocolAdded) return;
  setWorkerUrl(workerUrl);
  addProtocol('pmtiles', new Protocol().tile);
  protocolAdded = true;
}

/** Our data layers sit below this basemap layer (roads and labels stay on top). */
export const DATA_BEFORE: string = (basemap as { metadata: { data_before: string } }).metadata.data_before;

export const EXEMPT_COLOR = '#c9d4de';
export const FILTERED_COLOR = '#ebe8e1';
const AREA_LINE = '#1d3a52';

export interface MapOptions {
  container: HTMLElement;
  hash?: string | false;
  interactive?: boolean;
  center?: [number, number];
  zoom?: number;
}

export function createMap(o: MapOptions): MlMap {
  ensureProtocol();
  return new MaplibreMap({
    container: o.container,
    style: basemap as unknown as StyleSpecification,
    center: o.center ?? MADISON_CENTER,
    zoom: o.zoom ?? 11.2,
    minZoom: 9.5,
    maxZoom: 19,
    maxBounds: MADISON_BOUNDS,
    hash: o.hash ?? false,
    renderWorldCopies: false,
    fadeDuration: 150,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
    interactive: o.interactive ?? true,
    boxZoom: false, // shift-drag is used for box selection in group compare
  });
}

/** fill-color for sites before metrics arrive: muted, by property_class. */
export const classColorExpression: ExpressionSpecification = [
  'match', ['get', 'property_class'],
  ...Object.entries(CLASS_COLORS).flat(),
  ['case', ['in', 'AG', ['to-string', ['get', 'property_class']]], CLASS_COLOR_AG, CLASS_COLOR_OTHER],
] as unknown as ExpressionSpecification;

/** Every layer on the sites source, with the minzoom it is created with. */
const SITE_LAYER_MINZOOM = {
  'sites-fill': 0, 'sites-line': 13.5, 'sites-group': 0, 'sites-hover': 0, 'sites-sel-casing': 0, 'sites-sel': 0,
} as const;

export function addSiteLayers(map: MlMap, sitesUrl: string, prefix = ''): void {
  const src = `${prefix}sites`;
  map.addSource(src, {
    type: 'vector',
    url: `pmtiles://${sitesUrl}`,
    promoteId: { sites: 'site_parcel_id' },
    attribution: 'Parcels: City of Madison Assessor, via Strong Towns Madison',
  });
  const before = DATA_BEFORE;
  map.addLayer({
    id: `${prefix}sites-fill`, type: 'fill', source: src, 'source-layer': 'sites',
    paint: { 'fill-color': classColorExpression, 'fill-opacity': 0.92, 'fill-antialias': false },
  }, before);
  map.addLayer({
    id: `${prefix}sites-line`, type: 'line', source: src, 'source-layer': 'sites', minzoom: SITE_LAYER_MINZOOM['sites-line'],
    paint: {
      'line-color': '#ffffff',
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, 0.55],
      'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.3, 17, 1],
    },
  }, before);
}

/** Hover / selection / group outlines for sites, drawn above roads. */
export function addSiteHighlightLayers(map: MlMap, prefix = ''): void {
  const src = `${prefix}sites`;
  const state = (k: string) => ['boolean', ['feature-state', k], false] as unknown as ExpressionSpecification;
  map.addLayer({
    id: `${prefix}sites-group`, type: 'line', source: src, 'source-layer': 'sites',
    paint: {
      'line-color': ['match', ['feature-state', 'grp'], 1, GROUP_COLORS.group1, 2, GROUP_COLORS.group2, 'rgba(0,0,0,0)'],
      'line-width': ['match', ['feature-state', 'grp'], [1, 2], 2.5, 0],
    },
  });
  map.addLayer({
    id: `${prefix}sites-hover`, type: 'line', source: src, 'source-layer': 'sites',
    paint: {
      'line-color': SELECT_CASING,
      'line-width': ['case', state('hover'), 1.5, 0],
      'line-opacity': 0.85,
    },
  });
  map.addLayer({
    id: `${prefix}sites-sel-casing`, type: 'line', source: src, 'source-layer': 'sites',
    paint: { 'line-color': SELECT_CASING, 'line-width': ['case', state('sel'), 5, 0] },
  });
  map.addLayer({
    id: `${prefix}sites-sel`, type: 'line', source: src, 'source-layer': 'sites',
    paint: { 'line-color': SELECT_HALO, 'line-width': ['case', state('sel'), 2.5, 0] },
  });
}

/** Site fill-color once metrics are loaded. */
export function siteMetricExpression(key: MetricKey, r: Range | null): ExpressionSpecification {
  return [
    'case',
    ['boolean', ['feature-state', 'out'], false], FILTERED_COLOR,
    ['boolean', ['feature-state', 'x'], false], EXEMPT_COLOR,
    fillExpression(['feature-state', key] as unknown as ExpressionSpecification, r),
  ] as unknown as ExpressionSpecification;
}

// ---- Area overlays (area plans / alder districts) -------------------------

export function addAreaLayers(map: MlMap): void {
  const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  map.addSource('areas', { type: 'geojson', data: empty, promoteId: 'name' });
  map.addSource('area-labels', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'areas-fill', type: 'fill', source: 'areas',
    paint: { 'fill-color': '#d9d4c7', 'fill-opacity': 0.85 },
  }, DATA_BEFORE);
  map.addLayer({
    id: 'areas-line', type: 'line', source: 'areas',
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': AREA_LINE,
      'line-opacity': 0.55,
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 14, 1.6],
    },
  });
  map.addLayer({
    id: 'areas-hover', type: 'line', source: 'areas',
    paint: {
      'line-color': SELECT_CASING,
      'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 2.5, 0],
    },
  });
  map.addLayer({
    id: 'areas-group', type: 'line', source: 'areas',
    paint: {
      'line-color': ['match', ['feature-state', 'grp'], 1, GROUP_COLORS.group1, 2, GROUP_COLORS.group2, 'rgba(0,0,0,0)'],
      'line-width': ['match', ['feature-state', 'grp'], [1, 2], 3.5, 0],
    },
  });
  map.addLayer({
    id: 'areas-sel-casing', type: 'line', source: 'areas',
    paint: { 'line-color': SELECT_CASING, 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 6, 0] },
  });
  map.addLayer({
    id: 'areas-sel', type: 'line', source: 'areas',
    paint: { 'line-color': SELECT_HALO, 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 3, 0] },
  });
  map.addLayer({
    id: 'areas-label', type: 'symbol', source: 'area-labels',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10.5, 13, 13],
      'text-max-width': 8,
      'text-padding': 4,
      'text-letter-spacing': 0.02,
    },
    paint: { 'text-color': '#16202a', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.6 },
  });
}

/** Area-weighted centroid of the largest polygon ring; good enough for labels. */
export function labelPoint(g: GeoJSON.Geometry): [number, number] | null {
  const polys: GeoJSON.Position[][][] =
    g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  let best: { a: number; c: [number, number] } | null = null;
  for (const poly of polys) {
    const ring = poly[0];
    if (!ring || ring.length < 3) continue;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x0, y0] = ring[j]! as [number, number];
      const [x1, y1] = ring[i]! as [number, number];
      const f = x0 * y1 - x1 * y0;
      a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    if (Math.abs(a) < 1e-12) continue;
    const c: [number, number] = [cx / (3 * a), cy / (3 * a)];
    if (!best || Math.abs(a) > best.a) best = { a: Math.abs(a), c };
  }
  return best?.c ?? null;
}

export function setAreaData(map: MlMap, rows: AreaRow[]): void {
  const features: GeoJSON.Feature[] = rows.map((r) => ({
    type: 'Feature',
    geometry: r.geometry,
    properties: {
      name: r.name,
      nt: r.net_taxes_per_sqft, lv: r.land_value_per_sqft, ai: r.alignment_index,
      ts: r.taxes_per_city_street_sqft, vp: r.vehicle_surface_per_du, pv: r.people_to_vehicle_ratio_pct,
    },
  }));
  (map.getSource('areas') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  const labels: GeoJSON.Feature[] = [];
  for (const r of rows) {
    const p = labelPoint(r.geometry);
    if (p) labels.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { name: r.name } });
  }
  (map.getSource('area-labels') as GeoJSONSource).setData({ type: 'FeatureCollection', features: labels });
}

export function areaMetricExpression(key: MetricKey, r: Range | null): ExpressionSpecification {
  return fillExpression(['get', key] as unknown as ExpressionSpecification, r);
}

// ---- Visibility by overlay mode and zoom ----------------------------------

const ramp = (a: number, b: number): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], FADE_START, a, FADE_END, b] as unknown as ExpressionSpecification;

/**
 * Which overlay is drawn at which zoom.
 * - auto: area fill below FADE_START, sites above FADE_END, cross-fade between.
 * - pinned area: area fill at every zoom, sites as faint outlines only.
 * - pinned parcels: sites only; areas as outlines.
 * Aggregate-only metrics keep the area fill at every zoom (sites can't show them).
 * Sites layers only exist from SITES_MINZOOM unless parcels are pinned: a layer
 * below its minzoom fetches no tiles, so the low-zoom sites tiles (pinned-parcels
 * only) aren't downloaded just to be drawn at opacity 0.
 */
export function applyMode(map: MlMap, mode: OverlayMode, metric: MetricKey): void {
  const aggOnly = METRIC_BY_KEY[metric].aggregateOnly;
  let areaFill: number | ExpressionSpecification;
  let siteFill: number | ExpressionSpecification;
  if (mode === 'parcels') {
    areaFill = 0; siteFill = 0.92;
  } else if (mode === 'auto' && !aggOnly) {
    areaFill = ramp(0.82, 0); siteFill = ramp(0, 0.92);
  } else {
    areaFill = 0.8; siteFill = 0;
  }
  const siteMin = mode === 'parcels' ? 0 : SITES_MINZOOM;
  for (const [id, own] of Object.entries(SITE_LAYER_MINZOOM)) map.setLayerZoomRange(id, Math.max(siteMin, own), 24);
  map.setPaintProperty('areas-fill', 'fill-opacity', areaFill);
  map.setPaintProperty('sites-fill', 'fill-opacity', siteFill);
  // With sites hidden, keep their outlines visible when zoomed in so lots read.
  map.setPaintProperty('sites-line', 'line-color', siteFill === 0 ? '#5b6470' : '#ffffff');
  map.setLayoutProperty('areas-label', 'visibility', mode === 'parcels' ? 'none' : 'visible');
  map.setPaintProperty('areas-label', 'text-opacity',
    mode === 'auto' && !aggOnly
      ? (['interpolate', ['linear'], ['zoom'], FADE_START, 1, FADE_END + 0.6, 0] as unknown as ExpressionSpecification)
      : 1);
}

/** The overlay whose colors the legend should describe at this zoom. */
export function activeOverlay(mode: OverlayMode, area: AreaOverlay, metric: MetricKey, zoom: number): 'sites' | AreaOverlay {
  if (mode === 'parcels') return 'sites';
  if (mode !== 'auto') return mode;
  if (METRIC_BY_KEY[metric].aggregateOnly) return area;
  return zoom >= (FADE_START + FADE_END) / 2 ? 'sites' : area;
}

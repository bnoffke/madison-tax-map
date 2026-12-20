import './theme.css';
import { LngLatBounds, NavigationControl } from 'maplibre-gl';
import { METRIC_BY_KEY, METRIC_VALUE_FIELD } from './config/metrics';
import { AREA_OVERLAYS, type AreaOverlay } from './config/overlays';
import { Areas } from './app/areas';
import { City } from './app/city';
import { createDetails } from './app/details';
import { areaFor, createMapController, pushFilterStates, type MapEvents } from './app/map-controller';
import { cacheGet, cacheSet } from './data/cache';
import type { Db } from './data/duckdb';
import { asset, catalogVersion, fetchManifest, type Manifest } from './data/manifest';
import { toLngLat } from './data/proj';
import type { AddressIndex, AreaRow, SiteTable } from './data/queries';
import { addAreaLayers, addSiteHighlightLayers, addSiteLayers, createMap } from './map/layers';
import { createStore, initialState, type Selection } from './state/store';
import { decode, syncUrl } from './state/url';
import { mountCompare } from './ui/compare';
import { $, prefersReducedMotion, toast } from './ui/dom';
import { mountDrawer } from './ui/drawer';
import { openGlossary } from './ui/glossary';
import type { LegendInput } from './ui/legend';
import { mountPanel } from './ui/panel';
import { mountParcelView } from './ui/parcel-view';
import { mountSearch } from './ui/search';
import { status } from './ui/status';
import { hideTooltip, showAreaTooltip, showSiteTooltip } from './ui/tooltip';

performance.mark('app:start');

// ---- state -----------------------------------------------------------------
const store = createStore({ ...initialState, ...decode(location.search) });
const areas = new Areas();
let city: City | null = null;
let year: number | null = null;
let sitesUrl: string | null = null;
let catalogVer: string | null = null;
let manifest: Manifest | null = null;

// ---- data ------------------------------------------------------------------
const manifestP = fetchManifest();
let dbP: Promise<Db> | null = null;

function db(): Promise<Db> {
  if (!dbP) {
    dbP = import('./data/duckdb').then((m) => m.connect((step) => { if (!city) status.show(`${step}…`, 'The first visit takes longer; later visits load from your browser.'); }));
    dbP.catch(() => { dbP = null; });
  }
  return dbP;
}

/**
 * Cached-or-loaded data. `version` is the asset URL (immutable, versioned) for
 * web assets, or the catalog ETag for DuckDB queries, so new data invalidates it.
 */
async function cached<T>(key: string, version: string | null, load: () => Promise<T>): Promise<T> {
  if (version) {
    const hit = await cacheGet<T>(key, version);
    if (hit) return hit;
  }
  const value = await load();
  if (version) void cacheSet(key, version, value);
  return value;
}

/** Catalog ETag, fetched only when the DuckDB fallback needs a cache version. */
let versionP: Promise<string | null> | null = null;
const catalogVer_ = () => (versionP ??= catalogVersion().then((v) => (catalogVer = v)));

const details = createDetails(db, () => year!, () => city?.sites ?? null);

const areaLoads = new Map<AreaOverlay, Promise<void>>();
function ensureAreas(overlay: AreaOverlay): Promise<void> {
  let p = areaLoads.get(overlay);
  if (!p) {
    p = (async () => {
      const cfg = AREA_OVERLAYS[overlay];
      const a = manifest && asset(manifest, cfg.table);
      const rows = a
        ? await cached<AreaRow[]>(`areas:${overlay}:${year}`, a.url, async () => (await import('./data/assets')).loadAreasAsset(a, cfg))
        : await cached<AreaRow[]>(`areas:${overlay}:${year}`, await catalogVer_(), async () =>
            (await import('./data/queries')).loadAreas(await db(), overlay, year!));
      areas.set(overlay, rows);
      performance.mark(`areas:${overlay}`);
      controller.onAreasLoaded(overlay);
      panel.refreshLegend();
      drawer.refresh();
      compare.resync();
    })();
    p.catch(() => areaLoads.delete(overlay));
    areaLoads.set(overlay, p);
  }
  return p;
}

async function loadData() {
  status.show('Loading the map…', 'Parcel shapes and the basemap');
  manifest = await manifestP;
  year = manifest.layers.sites.year;
  sitesUrl = manifest.layers.sites.url;
  // Without published web assets, everything comes from DuckDB (slow cold start).
  const sitesAsset = asset(manifest, 'fact_sites');
  if (sitesAsset) performance.mark('data:assets');
  await mapReady;
  addAreaLayers(map);
  addSiteLayers(map, manifest.layers.sites.url);
  addSiteHighlightLayers(map);
  controller = createMapController(map, store, areas, events, manifest.layers.sites.minzoom);
  performance.mark('map:layers');

  status.show('Loading city data…', 'Values and taxes for every parcel in Madison');
  const firstArea = areaFor(store.get());
  await ensureAreas(firstArea);
  const sites = sitesAsset
    ? await cached<SiteTable>(`sites:${year}`, sitesAsset.url, async () => (await import('./data/assets')).loadSitesAsset(sitesAsset, year!))
    : await cached<SiteTable>(`sites:${year}`, await catalogVer_(), async () =>
        (await import('./data/queries')).loadSites(await db(), year!));
  city = new City(sites);
  const f = city.sanitize(store.get().filters);
  if (JSON.stringify(f) !== JSON.stringify(store.get().filters)) store.set({ filters: f });
  city.applyFilters(store.get().filters);
  controller.setCity(city);
  performance.mark('metrics:painted');
  panel.refreshFilters();
  panel.refreshLegend();
  drawer.refresh();
  parcelView.cityReady();
  compare.resync();
  status.done();
  window.__app.metricsReady = true;
  void resolveDeepLink();
  // Warm the other area overlay when idle (small). The address index loads
  // when someone focuses search (a 1.3 MB asset, or a ~12 MB fact_parcels scan
  // on the DuckDB fallback), then lives in IndexedDB.
  const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500));
  idle(() => {
    void ensureAreas(firstArea === 'area_plans' ? 'alder_districts' : 'area_plans');
  });
}

let addrP: Promise<AddressIndex> | null = null;
function addressIndex(): Promise<AddressIndex> {
  addrP ??= (async () => {
    const m = await manifestP;
    const a = asset(m, 'fact_parcels');
    const y = m.layers.sites.year;
    if (a) return cached<AddressIndex>(`addresses:${y}`, a.url, async () => (await import('./data/assets')).loadAddressesAsset(a));
    return cached<AddressIndex>(`addresses:${y}`, await catalogVer_(), async () =>
      (await import('./data/queries')).loadAddressIndex(await db(), y));
  })();
  addrP.catch(() => { addrP = null; });
  return addrP;
}

/** Links can name a parcel or site with no camera; find it and frame it. */
async function resolveDeepLink() {
  const sel = store.get().selection;
  if (sel?.kind !== 'site') {
    if (sel?.kind === 'area' && !location.hash.includes('map=')) zoomTo(sel);
    return;
  }
  try {
    let siteId = sel.siteId;
    if (!siteId && sel.parcelId) {
      // The address index (a small asset) usually knows the parcel; DuckDB otherwise.
      let found: { site: string; x: number; y: number } | null = null;
      if (manifest && asset(manifest, 'fact_parcels')) {
        const idx = await addressIndex();
        const k = idx.parcelId.indexOf(sel.parcelId);
        if (k >= 0) found = { site: idx.siteId[k]!, x: idx.x[k]!, y: idx.y[k]! };
      }
      if (!found) {
        const p = await details.parcel(sel.parcelId);
        if (p) found = { site: p.site_parcel_id, x: p.x ?? NaN, y: p.y ?? NaN };
      }
      if (!found) { store.set({ selection: null, full: false }); toast('Parcel not found'); return; }
      siteId = found.site;
      if (Number.isFinite(found.x) && Number.isFinite(found.y)) details.hintPoint(siteId, found.x, found.y);
      // A single-parcel site has no unit view.
      const np = city?.sites.np[city.index.get(siteId) ?? -1] ?? 1;
      store.set({ selection: { kind: 'site', siteId, parcelId: np > 1 ? sel.parcelId : null } });
    }
    if (!location.hash.includes('map=')) zoomTo(store.get().selection!, false);
  } catch (e) {
    console.error(e);
  }
}

// ---- map -------------------------------------------------------------------
const map = createMap({ container: $('map'), hash: 'map' });
map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
const mapReady = new Promise<void>((r) => map.once('load', () => r()));
map.once('idle', () => performance.mark('map:first-idle'));

async function zoomTo(sel: Selection, animate = true) {
  const move = (opts: { center: [number, number]; zoom: number }) =>
    animate && !prefersReducedMotion() ? map.flyTo({ ...opts, duration: 900 }) : map.jumpTo(opts);
  if (sel.kind === 'site') {
    const i = city?.index.get(sel.siteId);
    const sx = i !== undefined ? city!.sites.x[i]! : NaN, sy = i !== undefined ? city!.sites.y[i]! : NaN;
    if (Number.isFinite(sx) && Number.isFinite(sy)) {
      move({ center: toLngLat(sx, sy), zoom: Math.max(map.getZoom(), 16.5) });
      return;
    }
    const d = await details.site(sel.siteId);
    const p = d.parcels.find((x) => x.x != null && x.y != null);
    if (p) move({ center: toLngLat(p.x!, p.y!), zoom: Math.max(map.getZoom(), 16.5) });
  } else {
    await ensureAreas(sel.overlay);
    const a = areas.find(sel.overlay, sel.name);
    if (!a) return;
    const b = new LngLatBounds();
    const walk = (c: unknown): void => {
      if (Array.isArray(c) && typeof c[0] === 'number') b.extend(c as [number, number]);
      else if (Array.isArray(c)) c.forEach(walk);
    };
    if ('coordinates' in a.geometry) walk(a.geometry.coordinates);
    map.fitBounds(b, { padding: { top: 60, bottom: 60, left: 360, right: 420 }, duration: animate && !prefersReducedMotion() ? 900 : 0 });
  }
}

const legendInput = (): LegendInput => {
  const s = store.get();
  const active = controller ? controller.active() : 'sites';
  if (active === 'sites') {
    const key = METRIC_BY_KEY[s.metric].aggregateOnly ? 'nt' : s.metric;
    return {
      metric: key, overlay: 'sites', range: city?.siteRange(key) ?? null,
      values: city?.metricValues(key) ?? null,
      keep: city ? (i) => city!.taxed[i] === 1 && city!.out[i] === 0 : undefined,
      year, filtered: !!city && city.filteredCount() < city.sites.n, loading: !city,
    };
  }
  const rows = areas.get(active);
  const field = METRIC_VALUE_FIELD[s.metric];
  return {
    metric: s.metric, overlay: active, range: areas.range(active, s.metric),
    values: rows ? rows.map((r) => (r[field] as number | null) ?? NaN) : null,
    year, filtered: false, loading: !rows,
  };
};

/**
 * Start DuckDB on the first sign of intent (hovering a feature, focusing search)
 * so a later click doesn't wait on the ~6 MB catalog connect. A cold visit
 * connects at boot anyway; a cached visit only connects if someone engages.
 */
let prewarmed = false;
function prewarm() {
  if (prewarmed || !city) return;
  prewarmed = true;
  performance.mark('duckdb:prewarm');
  void db().catch(() => { prewarmed = false; });
}

const events: MapEvents = {
  hover(e, p) {
    if (!e) return hideTooltip();
    prewarm();
    const s = store.get();
    const rect = map.getContainer().getBoundingClientRect();
    const x = rect.left + p.x, y = rect.top + p.y;
    const foot = s.compare ? 'Click to add to comparison' : 'Click for details';
    if (e.kind === 'site') {
      if (!city) return hideTooltip();
      const key = METRIC_BY_KEY[s.metric].aggregateOnly ? 'nt' : s.metric;
      showSiteTooltip(city, e.id, key, city.siteRange(key), x, y, foot);
    } else {
      showAreaTooltip(areas, e.overlay, e.name, s.metric, areas.range(e.overlay, s.metric), x, y, foot);
    }
  },
  click(e) {
    hideTooltip();
    if (e.kind === 'site' && e.bounds) details.hint(e.id, e.bounds);
    if (store.get().compare) {
      compare.toggle(e.kind === 'site' ? { overlay: 'parcels', id: e.id } : { overlay: e.overlay, id: e.name });
      return;
    }
    if (e.kind === 'site') store.set({ selection: { kind: 'site', siteId: e.id, parcelId: null }, full: false });
    else store.set({ selection: { kind: 'area', overlay: e.overlay, name: e.name }, full: false });
  },
  needAreas(overlay) {
    if (year != null) void ensureAreas(overlay);
  },
  viewChanged: (() => {
    let last = '';
    return () => {
      const a = controller?.active() ?? '';
      if (a !== last) { last = a; panel.refreshLegend(); }
    };
  })(),
};

let controller!: ReturnType<typeof createMapController>;

// ---- UI --------------------------------------------------------------------
async function share() {
  try {
    await navigator.clipboard.writeText(location.href);
    toast('Link copied');
  } catch {
    prompt('Copy this link:', location.href);
  }
}

function selectionPick() {
  const sel = store.get().selection;
  if (!sel) return undefined;
  return sel.kind === 'site' ? { overlay: 'parcels' as const, id: sel.siteId } : { overlay: sel.overlay, id: sel.name };
}

const panel = mountPanel($('controls'), store, {
  legend: legendInput,
  openGlossary,
  share,
  toggleCompare: () => (store.get().compare ? compare.stop() : compare.start()),
  city: () => city,
});

const compare = mountCompare($('tray'), $('sheet'), {
  store, map, areas,
  city: () => city,
  active: () => controller?.active() ?? 'sites',
  setGroupState: (items) => controller?.setGroupState(items),
});

const drawer = mountDrawer($('drawer'), {
  store, areas, details,
  city: () => city,
  openFull: () => store.set({ full: true }),
  compareAdd: () => compare.start(selectionPick()),
  zoomTo: (sel) => void zoomTo(sel),
});

const parcelView = mountParcelView($('pv'), {
  store, details,
  city: () => city,
  sitesUrl: () => sitesUrl,
  year: () => year,
  share,
  compareAdd: () => { compare.start(selectionPick()); store.set({ full: false }); },
});

$('search').addEventListener('focusin', prewarm);
mountSearch($('search'), addressIndex, (hit) => {
  details.hintPoint(hit.siteId, hit.x, hit.y);
  const np = city?.sites.np[city.index.get(hit.siteId) ?? -1] ?? 1;
  store.set({ selection: { kind: 'site', siteId: hit.siteId, parcelId: np > 1 ? hit.parcelId : null } });
  if (Number.isFinite(hit.x)) {
    const center = toLngLat(hit.x, hit.y);
    const opts = { center, zoom: Math.max(map.getZoom(), 17) };
    if (prefersReducedMotion()) map.jumpTo(opts); else map.flyTo({ ...opts, duration: 1100 });
  }
});

store.subscribe((s, p) => {
  if (s.filters !== p.filters && city) {
    const changed = city.applyFilters(s.filters);
    pushFilterStates(map, city, changed);
    panel.refreshLegend();
  }
  if (!popping) syncUrl(s, s.full !== p.full || s.selection !== p.selection);
});

// Back/forward restores view state (e.g. closing the full parcel view).
let popping = false;
window.addEventListener('popstate', () => {
  popping = true;
  const d = decode(location.search);
  store.set({ selection: d.selection ?? null, full: d.full ?? false });
  popping = false;
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const s = store.get();
  if (s.compare?.open) store.set({ compare: { ...s.compare, open: false } });
  else if (!s.full && s.selection) store.set({ selection: null });
});

// New nightly data: offer a reload when the catalog changes while the tab is open.
window.addEventListener('focus', async () => {
  let fresh = false;
  try {
    if (manifest?.assets) {
      const m = await fetchManifest();
      fresh = m.updated_at !== manifest.updated_at;
    } else if (catalogVer) {
      const v = await catalogVersion();
      fresh = !!v && v !== catalogVer;
    }
  } catch { /* offline: say nothing */ }
  if (fresh) status.notice('New data is available.', 'Reload', () => location.reload());
});

// Hooks for headless QA.
declare global {
  interface Window {
    __app: { map: typeof map; store: typeof store; metricsReady: boolean; city: () => City | null; details: typeof details; minimap: () => unknown };
  }
}
window.__app = { map, store, metricsReady: false, city: () => city, details, minimap: () => parcelView.minimap() };

loadData().catch((err) => {
  console.error(err);
  status.error('Could not load city data.', () => location.reload());
});

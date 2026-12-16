// Tile manifest and catalog freshness. Both are tiny, served no-cache.

export const GCS = 'https://storage.googleapis.com';
export const MANIFEST_URL = `${GCS}/stmsn-meta/tiles/manifest.json`;
export const CATALOG_URL = `${GCS}/stmsn-meta/catalog/stmsn.ducklake`;
export const DATA_PATH = `${GCS}/stmsn-lake/`;

export interface TileLayer {
  url: string;
  year: number;
  minzoom: number;
  maxzoom: number;
  built_at: string;
}

/** A geometry-free Parquet file published with the tiles (stmsn_dbt export_web_asset). */
export interface WebAsset {
  url: string;
  year: number;
  bytes: number;
  built_at: string;
}

/** Assets are keyed by dbt model name (fact_sites, fact_parcels, fact_area_plans, ...). */
export interface Manifest {
  layers: { sites: TileLayer; [k: string]: TileLayer };
  /** Absent until stmsn_dbt publishes web assets; the app then falls back to DuckDB. */
  assets?: Record<string, WebAsset>;
  updated_at: string;
}

/**
 * Dev only: `?manifest=/dev-assets/manifest.json` points the app at local copies
 * of the web assets (scripts/dev-assets.py). Production builds ignore it.
 */
export function manifestUrl(): string {
  if (import.meta.env.DEV) {
    const m = new URLSearchParams(location.search).get('manifest');
    if (m && m.startsWith('/')) return m;
  }
  return MANIFEST_URL;
}

/** The asset for a model (`fact_sites` or `gold.fact_sites`) and this year, or null (use DuckDB). */
export function asset(m: Manifest, model: string): WebAsset | null {
  const a = m.assets?.[model.replace(/^.*\./, '')];
  return a && a.year === m.layers.sites.year ? a : null;
}

export async function fetchManifest(): Promise<Manifest> {
  const r = await fetch(manifestUrl(), { cache: 'no-store' });
  if (!r.ok) throw new Error(`manifest: HTTP ${r.status}`);
  return (await r.json()) as Manifest;
}

/**
 * A version string for the catalog: its ETag (changes on every nightly build).
 * Falls back to Last-Modified, then null when HEAD fails.
 */
export async function catalogVersion(): Promise<string | null> {
  try {
    const r = await fetch(CATALOG_URL, { method: 'HEAD', cache: 'no-store' });
    if (!r.ok) return null;
    return r.headers.get('etag') ?? r.headers.get('last-modified');
  } catch {
    return null;
  }
}

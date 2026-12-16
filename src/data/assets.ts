// Web assets: geometry-free Parquet copies of the latest year of stmsn_dbt
// models (fact_sites, fact_parcels, every overlay), published next to the tiles
// and listed in manifest.assets by model name. They carry every non-geometry
// column, so we read only the columns we use, with range requests (hyparquet),
// and the first paint needs neither DuckDB-WASM nor the catalog.
import { asyncBufferFromUrl, cachedAsyncBuffer, parquetMetadataAsync, parquetRead, type AsyncBuffer } from 'hyparquet';
import { decompress as zstd } from 'fzstd';
import type { AreaOverlayConfig } from '../config/overlays';
import type { WebAsset } from './manifest';
import type { AreaRow, AddressIndex, SiteTable } from './queries';
import { num } from './rows';

export interface Columns {
  n: number;
  col(name: string): ArrayLike<unknown> | undefined;
}

/**
 * Decode the named columns of a Parquet file (an ArrayBuffer, or a ranged
 * reader over a URL). Columns the file lacks are skipped (col() returns
 * undefined), so readers cope with models that gain or drop columns.
 */
export async function readColumns(file: AsyncBuffer, columns?: string[]): Promise<Columns> {
  const metadata = await parquetMetadataAsync(file);
  const n = Number(metadata.num_rows);
  const present = new Set(metadata.schema.slice(1).map((s) => s.name));
  const wanted = columns?.filter((c) => present.has(c));
  const parts = new Map<string, Array<{ start: number; data: ArrayLike<unknown> }>>();
  await parquetRead({
    file,
    metadata,
    columns: wanted,
    compressors: { ZSTD: (input, outputLength) => zstd(input, new Uint8Array(outputLength)) },
    onChunk: (c) => {
      let list = parts.get(c.columnName);
      if (!list) parts.set(c.columnName, (list = []));
      list.push({ start: c.rowStart, data: c.columnData });
    },
  });
  const cols = new Map<string, ArrayLike<unknown>>();
  for (const [name, list] of parts) {
    if (list.length === 1 && list[0]!.start === 0) {
      cols.set(name, list[0]!.data);
      continue;
    }
    const out = new Array<unknown>(n);
    for (const { start, data } of list) for (let i = 0; i < data.length && start + i < n; i++) out[start + i] = data[i];
    cols.set(name, out);
  }
  return { n, col: (name) => cols.get(name) };
}

/** Ranged reads of an asset; byteLength from the manifest saves a HEAD request. */
async function remote(a: WebAsset): Promise<AsyncBuffer> {
  const url = new URL(a.url, location.href).href;
  return cachedAsyncBuffer(await asyncBufferFromUrl({ url, byteLength: a.bytes }));
}

const f64 = (v: ArrayLike<unknown> | undefined, n: number): Float64Array => {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = v?.[i];
    out[i] = typeof x === 'number' ? x : typeof x === 'bigint' ? Number(x) : NaN;
  }
  return out;
};
const strs = (v: ArrayLike<unknown> | undefined, n: number): (string | null)[] => {
  const out = new Array<string | null>(n);
  for (let i = 0; i < n; i++) {
    const x = v?.[i];
    out[i] = x == null || x === '' ? null : String(x);
  }
  return out;
};

// ---- fact_sites -------------------------------------------------------------

export const SITE_COLUMNS = [
  'site_parcel_id', 'parcel_address', 'property_class', 'property_use', 'area_plan_name', 'alder_district_name',
  'parcel_ids', 'current_land_value', 'current_improvement_value', 'current_total_value', 'net_taxes',
  'lot_size', 'total_dwelling_units', 'net_taxes_per_sqft_lot', 'land_value_per_sqft_lot',
  'land_value_alignment_index', 'x_coord', 'y_coord',
];

/** fact_sites columns as the same table the DuckDB path builds. */
export function sitesFromColumns(c: Columns, year: number): SiteTable {
  const n = c.n;
  const ids = c.col('parcel_ids');
  const np = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const list = ids?.[i];
    np[i] = Array.isArray(list) && list.length > 0 ? list.length : 1;
  }
  return {
    year, n,
    id: strs(c.col('site_parcel_id'), n) as string[],
    addr: strs(c.col('parcel_address'), n),
    cls: strs(c.col('property_class'), n),
    use: strs(c.col('property_use'), n),
    ap: strs(c.col('area_plan_name'), n),
    ad: strs(c.col('alder_district_name'), n),
    np,
    landValue: f64(c.col('current_land_value'), n),
    imprValue: f64(c.col('current_improvement_value'), n),
    totalValue: f64(c.col('current_total_value'), n),
    netTaxes: f64(c.col('net_taxes'), n),
    lotSize: f64(c.col('lot_size'), n),
    dwellingUnits: f64(c.col('total_dwelling_units'), n),
    nt: f64(c.col('net_taxes_per_sqft_lot'), n),
    lv: f64(c.col('land_value_per_sqft_lot'), n),
    ai: f64(c.col('land_value_alignment_index'), n),
    x: f64(c.col('x_coord'), n),
    y: f64(c.col('y_coord'), n),
  };
}

export async function loadSitesAsset(a: WebAsset, year: number): Promise<SiteTable> {
  return sitesFromColumns(await readColumns(await remote(a), SITE_COLUMNS), year);
}

// ---- overlays (fact_area_plans, fact_alder_districts, ...) ------------------

const AREA_METRICS = [
  'geom_4326_geojson', 'total_land_value', 'total_improvement_value', 'total_value', 'total_net_taxes',
  'total_area', 'net_taxes_per_sqft_lot', 'land_value_per_sqft_lot', 'land_value_alignment_index',
  'taxes_per_city_maint_street_sqft', 'vehicle_surface_area_per_dwelling_unit', 'people_to_vehicle_surface_ratio',
  'total_people_impervious_surface_area', 'total_vehicle_impervious_surface_area', 'total_dwelling_units',
];

export function areaColumns(cfg: Pick<AreaOverlayConfig, 'nameField'>): string[] {
  return [cfg.nameField, ...AREA_METRICS];
}

export function areasFromColumns(c: Columns, nameField: string): AreaRow[] {
  const out: AreaRow[] = [];
  const v = (name: string, i: number) => num(c.col(name)?.[i]);
  for (let i = 0; i < c.n; i++) {
    // A JSON-typed column: hyparquet parses it; a plain string column needs JSON.parse.
    const raw = c.col('geom_4326_geojson')?.[i];
    const geometry = (typeof raw === 'string' ? JSON.parse(raw) : raw) as GeoJSON.Geometry | null;
    if (!geometry || typeof geometry !== 'object' || !('type' in geometry)) continue;
    const pv = v('people_to_vehicle_surface_ratio', i);
    out.push({
      name: String(c.col(nameField)?.[i]),
      geometry,
      land_value: v('total_land_value', i),
      improvement_value: v('total_improvement_value', i),
      total_value: v('total_value', i),
      net_taxes: v('total_net_taxes', i),
      lot_size: v('total_area', i),
      net_taxes_per_sqft: v('net_taxes_per_sqft_lot', i),
      land_value_per_sqft: v('land_value_per_sqft_lot', i),
      alignment_index: v('land_value_alignment_index', i),
      taxes_per_city_street_sqft: v('taxes_per_city_maint_street_sqft', i),
      vehicle_surface_per_du: v('vehicle_surface_area_per_dwelling_unit', i),
      people_to_vehicle_ratio_pct: pv == null ? null : pv * 100,
      total_people_surface: v('total_people_impervious_surface_area', i),
      total_vehicle_surface: v('total_vehicle_impervious_surface_area', i),
      total_dwelling_units: v('total_dwelling_units', i),
    });
  }
  return out;
}

export async function loadAreasAsset(a: WebAsset, cfg: AreaOverlayConfig): Promise<AreaRow[]> {
  return areasFromColumns(await readColumns(await remote(a), areaColumns(cfg)), cfg.nameField);
}

// ---- fact_parcels: address search -------------------------------------------

export const ADDRESS_COLUMNS = ['full_address', 'parcel_id', 'site_parcel_id', 'x_coord', 'y_coord'];

/** Addressed parcels, sorted by address (search lists matches in index order). */
export function addressesFromColumns(c: Columns): AddressIndex {
  const a = c.col('full_address'), p = c.col('parcel_id'), s = c.col('site_parcel_id');
  const xs = c.col('x_coord'), ys = c.col('y_coord');
  const keep: number[] = [];
  for (let i = 0; i < c.n; i++) if (typeof a?.[i] === 'string' && a[i] !== '') keep.push(i);
  const addrOf = (i: number) => a![i] as string;
  keep.sort((i, j) => (addrOf(i) < addrOf(j) ? -1 : addrOf(i) > addrOf(j) ? 1 : 0));
  const x = new Float64Array(keep.length), y = new Float64Array(keep.length);
  keep.forEach((i, k) => {
    x[k] = typeof xs?.[i] === 'number' ? (xs[i] as number) : NaN;
    y[k] = typeof ys?.[i] === 'number' ? (ys[i] as number) : NaN;
  });
  return {
    addr: keep.map(addrOf),
    parcelId: keep.map((i) => String(p?.[i])),
    siteId: keep.map((i) => String(s?.[i])),
    x, y,
  };
}

export async function loadAddressesAsset(a: WebAsset): Promise<AddressIndex> {
  return addressesFromColumns(await readColumns(await remote(a), ADDRESS_COLUMNS));
}

// Queries for the map. Never select site/parcel geometry here: shapes come from
// PMTiles; numbers come from DuckDB and are joined by site_parcel_id.
import type { AreaOverlay } from '../config/overlays';
import { AREA_OVERLAYS } from '../config/overlays';
import type { Db } from './duckdb';
import { num, str } from './rows';

/** Every site for one year, column-oriented (fast to build, cache and scan). */
export interface SiteTable {
  year: number;
  n: number;
  id: string[];
  addr: (string | null)[];
  cls: (string | null)[];
  use: (string | null)[];
  ap: (string | null)[];
  ad: (string | null)[];
  /** Parcels on the site (>1 for condos and similar). */
  np: Int32Array;
  landValue: Float64Array;
  imprValue: Float64Array;
  totalValue: Float64Array;
  netTaxes: Float64Array;
  lotSize: Float64Array;
  dwellingUnits: Float64Array;
  /** Map metrics; NaN = missing. */
  nt: Float64Array;
  lv: Float64Array;
  ai: Float64Array;
  /** A point inside the site, EPSG:8193 feet (NaN when unknown: the DuckDB fallback has none). */
  x: Float64Array;
  y: Float64Array;
}

const f64 = (v: ArrayLike<unknown> | undefined, n: number): Float64Array => {
  const out = new Float64Array(n);
  if (!v) return out.fill(NaN);
  for (let i = 0; i < n; i++) {
    const x = v[i];
    out[i] = typeof x === 'number' ? x : typeof x === 'bigint' ? Number(x) : NaN;
  }
  return out;
};
const strs = (v: ArrayLike<unknown> | undefined, n: number): (string | null)[] => {
  const out = new Array<string | null>(n);
  for (let i = 0; i < n; i++) out[i] = v ? str(v[i]) : null;
  return out;
};

export async function loadSites(db: Db, year: number): Promise<SiteTable> {
  // NaN for nulls: Arrow's typed-array view ignores the null bitmap.
  const d = (col: string, as: string) => `coalesce(${col}::double, 'NaN'::double) as ${as}`;
  const t = await db.table(
    `select site_parcel_id as id, parcel_address as addr, property_class as cls,
            property_use as use, area_plan_name as ap, alder_district_name as ad,
            coalesce(len(parcel_ids), 1)::int as np,
            ${d('current_land_value', 'land_value')}, ${d('current_improvement_value', 'impr_value')},
            ${d('current_total_value', 'total_value')}, ${d('net_taxes', 'net_taxes')},
            ${d('lot_size', 'lot_size')}, ${d('total_dwelling_units', 'dwelling_units')},
            ${d('net_taxes_per_sqft_lot', 'nt')}, ${d('land_value_per_sqft_lot', 'lv')},
            ${d('land_value_alignment_index', 'ai')}
     from silver.fact_sites where parcel_year = ?`,
    [year],
  );
  const n = t.numRows;
  const col = (name: string) => t.getChild(name)?.toArray();
  const npRaw = col('np');
  const np = new Int32Array(n);
  for (let i = 0; i < n; i++) np[i] = Number(npRaw?.[i] ?? 1) || 1;
  return {
    year, n,
    id: strs(col('id'), n) as string[],
    addr: strs(col('addr'), n),
    cls: strs(col('cls'), n),
    use: strs(col('use'), n),
    ap: strs(col('ap'), n),
    ad: strs(col('ad'), n),
    np,
    landValue: f64(col('land_value'), n),
    imprValue: f64(col('impr_value'), n),
    totalValue: f64(col('total_value'), n),
    netTaxes: f64(col('net_taxes'), n),
    lotSize: f64(col('lot_size'), n),
    dwellingUnits: f64(col('dwelling_units'), n),
    nt: f64(col('nt'), n),
    lv: f64(col('lv'), n),
    ai: f64(col('ai'), n),
    x: new Float64Array(n).fill(NaN),
    y: new Float64Array(n).fill(NaN),
  };
}

/** One area plan or alder district, with geometry, ready for a GeoJSON source. */
export interface AreaRow {
  name: string;
  geometry: GeoJSON.Geometry;
  land_value: number | null;
  improvement_value: number | null;
  total_value: number | null;
  net_taxes: number | null;
  lot_size: number | null;
  net_taxes_per_sqft: number | null;
  land_value_per_sqft: number | null;
  alignment_index: number | null;
  taxes_per_city_street_sqft: number | null;
  vehicle_surface_per_du: number | null;
  people_to_vehicle_ratio_pct: number | null;
  total_people_surface: number | null;
  total_vehicle_surface: number | null;
  total_dwelling_units: number | null;
}

export async function loadAreas(db: Db, overlay: AreaOverlay, year: number): Promise<AreaRow[]> {
  const cfg = AREA_OVERLAYS[overlay];
  const raw = await db.query(
    `select ${cfg.nameField} as name, geom_4326_geojson as g,
            total_land_value::double as land_value, total_improvement_value::double as improvement_value,
            total_value::double as total_value, total_net_taxes::double as net_taxes,
            total_area::double as lot_size,
            net_taxes_per_sqft_lot::double as nt, land_value_per_sqft_lot::double as lv,
            land_value_alignment_index::double as ai,
            taxes_per_city_maint_street_sqft::double as ts,
            vehicle_surface_area_per_dwelling_unit::double as vp,
            (people_to_vehicle_surface_ratio * 100)::double as pv,
            total_people_impervious_surface_area::double as people_surface,
            total_vehicle_impervious_surface_area::double as vehicle_surface,
            total_dwelling_units::double as dwelling_units
     from ${cfg.table}
     where year_number = (select max(year_number) from ${cfg.table} where year_number <= ?)
       and geom_4326_geojson is not null`,
    [year],
  );
  return raw.map((r) => ({
    name: String(r.name),
    geometry: JSON.parse(String(r.g)) as GeoJSON.Geometry,
    land_value: num(r.land_value),
    improvement_value: num(r.improvement_value),
    total_value: num(r.total_value),
    net_taxes: num(r.net_taxes),
    lot_size: num(r.lot_size),
    net_taxes_per_sqft: num(r.nt),
    land_value_per_sqft: num(r.lv),
    alignment_index: num(r.ai),
    taxes_per_city_street_sqft: num(r.ts),
    vehicle_surface_per_du: num(r.vp),
    people_to_vehicle_ratio_pct: num(r.pv),
    total_people_surface: num(r.people_surface),
    total_vehicle_surface: num(r.vehicle_surface),
    total_dwelling_units: num(r.dwelling_units),
  }));
}

/** Address index for search: one entry per parcel. */
export interface AddressIndex {
  addr: string[];
  parcelId: string[];
  siteId: string[];
  x: Float64Array;
  y: Float64Array;
}

export async function loadAddressIndex(db: Db, year: number): Promise<AddressIndex> {
  const t = await db.table(
    `select full_address as a, parcel_id as p, site_parcel_id as s,
            coalesce(x_coord, 'NaN'::double) as x, coalesce(y_coord, 'NaN'::double) as y
     from silver.fact_parcels
     where parcel_year = ? and full_address is not null
     order by full_address`,
    [year],
  );
  const n = t.numRows;
  const col = (name: string) => t.getChild(name)?.toArray();
  return {
    addr: strs(col('a'), n) as string[],
    parcelId: strs(col('p'), n) as string[],
    siteId: strs(col('s'), n) as string[],
    x: f64(col('x'), n),
    y: f64(col('y'), n),
  };
}

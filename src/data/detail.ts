// Drill-down queries. Lookups use stmsn's `serving` tables, laid out so one
// site's or parcel's rows sit in one row group: serving.fact_parcels_by_site
// (ordered by year, site, parcel) and serving.fact_tax_roll_by_parcel. Until a
// serving table exists in the catalog, queries fall back to the silver tables:
// fact_parcels (Hilbert-sorted, so those lookups carry an x/y bbox in
// EPSG:8193 feet) and fact_tax_roll.
import type { Db } from './duckdb';
import type { Bbox } from './proj';
import { num, str, type Row } from './rows';

export interface ParcelDetail {
  parcel_id: string;
  site_parcel_id: string;
  address: string | null;
  unit: string | null;
  property_class: string | null;
  property_use: string | null;
  home_style: string | null;
  year_built: number | null;
  bedrooms: number | null;
  full_baths: number | null;
  half_baths: number | null;
  living_area: number | null;
  dwelling_units: number | null;
  zoning: string | null;
  base_zoning: string | null;
  is_buildable_vacant: boolean | null;
  vacant_context: string | null;
  lot_size: number | null;
  land_value: number | null;
  improvement_value: number | null;
  total_value: number | null;
  net_taxes: number | null;
  total_taxes: number | null;
  land_share: number | null;
  alignment_index: number | null;
  net_taxes_per_sqft: number | null;
  land_value_per_sqft: number | null;
  x: number | null;
  y: number | null;
  owner_occupied: string | null;
}

const PARCEL_COLS = `
  parcel_id, site_parcel_id, coalesce(full_address, parcel_address) as address, unit::varchar as unit,
  property_class, property_use, home_style,
  year_built::double as year_built, bedrooms::double as bedrooms, full_baths::double as full_baths,
  half_baths::double as half_baths, total_living_area::double as living_area,
  total_dwelling_units::double as dwelling_units, zoning_all::varchar as zoning, base_zoning::varchar as base_zoning,
  is_buildable_vacant, vacant_context,
  lot_size::double as lot_size, current_land_value::double as land_value,
  current_improvement_value::double as improvement_value, current_total_value::double as total_value,
  net_taxes::double as net_taxes, total_taxes::double as total_taxes,
  land_share_property::double as land_share, land_value_alignment_index::double as alignment_index,
  net_taxes_per_sqft_lot::double as net_taxes_per_sqft, land_value_per_sqft_lot::double as land_value_per_sqft,
  x_coord as x, y_coord as y, owner_occupied::varchar as owner_occupied`;

function toParcel(r: Row): ParcelDetail {
  const b = r.is_buildable_vacant;
  return {
    parcel_id: String(r.parcel_id),
    site_parcel_id: String(r.site_parcel_id),
    address: str(r.address),
    unit: str(r.unit),
    property_class: str(r.property_class),
    property_use: str(r.property_use),
    home_style: str(r.home_style),
    year_built: num(r.year_built),
    bedrooms: num(r.bedrooms),
    full_baths: num(r.full_baths),
    half_baths: num(r.half_baths),
    living_area: num(r.living_area),
    dwelling_units: num(r.dwelling_units),
    zoning: str(r.zoning),
    base_zoning: str(r.base_zoning),
    is_buildable_vacant: typeof b === 'boolean' ? b : null,
    vacant_context: str(r.vacant_context),
    lot_size: num(r.lot_size),
    land_value: num(r.land_value),
    improvement_value: num(r.improvement_value),
    total_value: num(r.total_value),
    net_taxes: num(r.net_taxes),
    total_taxes: num(r.total_taxes),
    land_share: num(r.land_share),
    alignment_index: num(r.alignment_index),
    net_taxes_per_sqft: num(r.net_taxes_per_sqft),
    land_value_per_sqft: num(r.land_value_per_sqft),
    x: num(r.x),
    y: num(r.y),
    owner_occupied: str(r.owner_occupied),
  };
}

/**
 * Whether each serving table exists: unknown until first tried, false when the
 * catalog doesn't have it yet (the app then uses the silver fallback).
 */
const servingTables = new Map<string, boolean>();
const MISSING_TABLE = /Table with name \S+ does not exist|Catalog Error/i;

async function fromServing<T>(table: string, query: (t: string) => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  if (servingTables.get(table) !== false) {
    try {
      const out = await query(`serving.${table}`);
      servingTables.set(table, true);
      return out;
    } catch (e) {
      // Only a missing table means "not built yet"; anything else is a real error.
      if (servingTables.get(table) === true || !MISSING_TABLE.test(String(e))) throw e;
      servingTables.set(table, false);
    }
  }
  return fallback();
}

const bboxSql = (b: Bbox | null) => (b ? ' and x_coord between ? and ? and y_coord between ? and ?' : '');
const bboxParams = (b: Bbox | null) => (b ? [b.x0, b.x1, b.y0, b.y1] : []);

/** All parcels on a site (one for most; many for condos). */
export async function sitesParcels(db: Db, year: number, siteId: string, bbox: Bbox | null, expected: number | null = null): Promise<ParcelDetail[]> {
  const rows = await fromServing(
    'fact_parcels_by_site',
    (t) => db.query(`select ${PARCEL_COLS} from ${t} where parcel_year = ? and site_parcel_id = ? order by parcel_id`, [year, siteId]),
    () => sitesParcelsSilver(db, year, siteId, bbox, expected),
  );
  return rows.map(toParcel);
}

async function sitesParcelsSilver(db: Db, year: number, siteId: string, bbox: Bbox | null, expected: number | null): Promise<Row[]> {
  const run = (b: Bbox | null) =>
    db.query(
      `select ${PARCEL_COLS} from silver.fact_parcels
       where parcel_year = ?${bboxSql(b)} and site_parcel_id = ? order by parcel_id`,
      [year, ...bboxParams(b), siteId],
    );
  let rows = await run(bbox);
  // A bbox that misses some of the site's parcels (odd coordinates) falls back to a full scan.
  if (bbox && (rows.length === 0 || (expected != null && rows.length < expected))) rows = await run(null);
  return rows;
}

/** Look up the site for a parcel id (deep links name a parcel only). */
export async function parcelById(db: Db, year: number, parcelId: string): Promise<ParcelDetail | null> {
  // A parcel's id sorts next to its site's, so parcel_id statistics prune the serving table too.
  const sql = (t: string) => db.query(`select ${PARCEL_COLS} from ${t} where parcel_year = ? and parcel_id = ?`, [year, parcelId]);
  const rows = await fromServing('fact_parcels_by_site', sql, () => sql('silver.fact_parcels'));
  return rows[0] ? toParcel(rows[0]) : null;
}

export interface YoyRow {
  parcel_id: string;
  has_prev_year: boolean;
  prev_total_value: number | null;
  total_value_pct_change: number | null;
  prev_land_value: number | null;
  land_value_pct_change: number | null;
  prev_net_taxes: number | null;
  net_taxes: number | null;
  net_taxes_change: number | null;
  net_taxes_pct_change: number | null;
  use_changed: boolean;
  prev_property_use: string | null;
  zoning_changed: boolean;
  zoning_codes_added: string[];
  is_newly_platted: boolean;
}

export async function siteYoy(db: Db, year: number, siteId: string): Promise<YoyRow[]> {
  const rows = await db.query(
    `select parcel_id, has_prev_year, prev_current_total_value as prev_total_value,
            current_total_value_pct_change as total_value_pct_change,
            prev_current_land_value as prev_land_value, current_land_value_pct_change as land_value_pct_change,
            prev_net_taxes, net_taxes, net_taxes_change, net_taxes_pct_change,
            use_changed, prev_property_use, zoning_changed, zoning_codes_added, is_newly_platted
     from silver.fact_parcels_yoy where parcel_year = ? and site_parcel_id = ?`,
    [year, siteId],
  );
  return rows.map((r) => ({
    parcel_id: String(r.parcel_id),
    has_prev_year: r.has_prev_year === true,
    prev_total_value: num(r.prev_total_value),
    total_value_pct_change: num(r.total_value_pct_change),
    prev_land_value: num(r.prev_land_value),
    land_value_pct_change: num(r.land_value_pct_change),
    prev_net_taxes: num(r.prev_net_taxes),
    net_taxes: num(r.net_taxes),
    net_taxes_change: num(r.net_taxes_change),
    net_taxes_pct_change: num(r.net_taxes_pct_change),
    use_changed: r.use_changed === true,
    prev_property_use: str(r.prev_property_use),
    zoning_changed: r.zoning_changed === true,
    zoning_codes_added: Array.isArray(r.zoning_codes_added) ? (r.zoning_codes_added as unknown[]).map(String) : [],
    is_newly_platted: r.is_newly_platted === true,
  }));
}

export interface TaxYear {
  tax_year: number;
  total_assessed_value: number | null;
  land: number | null;
  improvement: number | null;
  net_tax: number | null;
  city_tax: number | null;
  county_tax: number | null;
  school_tax: number | null;
  matc_tax: number | null;
  /** net_tax / total_assessed_value * 100 */
  effective_rate: number | null;
  /** parcels contributing (for whole-building sums) */
  parcels: number;
  /** true for the assessment-only year appended from fact_parcels */
  assessmentOnly?: boolean;
}

const ID_RE = /^[0-9A-Za-z_-]{1,40}$/;

/**
 * Tax bills by year, summed over the given parcels (one for a unit, all of a
 * site's parcels for a whole building). Ids are validated and inlined: they are
 * a list, and prepared statements here take scalars.
 */
export async function taxHistory(db: Db, parcelIds: string[]): Promise<TaxYear[]> {
  const ids = parcelIds.filter((p) => ID_RE.test(p)).sort();
  if (!ids.length) return [];
  const list = ids.map((p) => `'${p}'`).join(',');
  const sql = (table: string, range: boolean) =>
    `select tax_year, count(*) as parcels,
            sum(total_assessed_value)::double as total, sum(assessed_value_land)::double as land,
            sum(assessed_value_improvement)::double as improvement, sum(net_tax)::double as net_tax,
            sum(city_tax)::double as city, sum(county_tax)::double as county,
            sum(school_tax)::double as school, sum(matc_tax)::double as matc
     from ${table}
     where ${range ? `parcel_id between '${ids[0]}' and '${ids[ids.length - 1]}' and ` : ''}parcel_id in (${list})
     group by tax_year order by tax_year`;
  // fact_tax_roll_by_parcel is ordered by parcel_id, so the between range lets
  // DuckDB skip every row group but one. fact_tax_roll is the fallback.
  const rows = await fromServing(
    'fact_tax_roll_by_parcel',
    (t) => db.query(sql(t, true)),
    () => db.query(sql('silver.fact_tax_roll', false)),
  );
  return rows.map((r) => {
    const total = num(r.total), net = num(r.net_tax);
    return {
      tax_year: Number(r.tax_year),
      total_assessed_value: total,
      land: num(r.land),
      improvement: num(r.improvement),
      net_tax: net,
      city_tax: num(r.city),
      county_tax: num(r.county),
      school_tax: num(r.school),
      matc_tax: num(r.matc),
      effective_rate: total && total > 0 && net != null ? (net / total) * 100 : null,
      parcels: Number(r.parcels),
    };
  });
}

/** Distinct sites whose parcels fall inside a bbox (for "vs. nearby"). */
export async function sitesInBbox(db: Db, year: number, b: Bbox): Promise<string[]> {
  const rows = await db.query(
    `select distinct site_parcel_id as s from silver.fact_parcels
     where parcel_year = ?${bboxSql(b)}`,
    [year, ...bboxParams(b)],
  );
  return rows.map((r) => String(r.s));
}

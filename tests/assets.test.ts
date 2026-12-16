import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADDRESS_COLUMNS, SITE_COLUMNS, addressesFromColumns, areaColumns, areasFromColumns, readColumns, sitesFromColumns,
} from '../src/data/assets';
import { AREA_OVERLAYS } from '../src/config/overlays';
import { siteBbox, sitesNear } from '../src/app/details';
import { changeDelta } from '../src/ui/drawer';

const buf = (name: string): ArrayBuffer => {
  const b = readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe('web assets', () => {
  it('reads only the requested fact_sites columns into a SiteTable', async () => {
    const c = await readColumns(buf('fact_sites-sample.parquet'), SITE_COLUMNS);
    expect(c.col('geom_4326_geojson')).toBeUndefined(); // not requested, not decoded
    const s = sitesFromColumns(c, 2026);
    expect(s.n).toBe(29);
    const i = s.id.indexOf('080924400635');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(s.np[i]).toBe(642); // length of parcel_ids
    expect(s.x[i]).toBeCloseTo(826446.9, 1);
    expect(s.y[i]).toBeCloseTo(509967.8, 1);
    expect(s.nt[i]).toBeCloseTo(1.5651, 4);
    expect(s.landValue[i]).toBeGreaterThan(0); // DECIMAL arrives as a number
    expect(s.cls[i]).toBe('Residential');
    for (const k of ['landValue', 'netTaxes', 'lotSize', 'nt', 'lv', 'ai', 'x', 'y'] as const) expect(s[k].length).toBe(29);
  });

  it('skips columns the file does not have', async () => {
    const c = await readColumns(buf('fact_sites-sample.parquet'), ['site_parcel_id', 'no_such_column']);
    expect(c.col('no_such_column')).toBeUndefined();
    const s = sitesFromColumns(c, 2026);
    expect(Number.isNaN(s.x[0])).toBe(true);
    expect(s.np[0]).toBe(1);
  });

  it('reads overlay rows by the overlay name column, GeoJSON in lon/lat', async () => {
    const cfg = AREA_OVERLAYS.area_plans;
    const c = await readColumns(buf('fact_area_plans-sample.parquet'), areaColumns(cfg));
    expect(c.n).toBe(2);
    const raw = c.col('geom_4326_geojson')![0];
    const g = typeof raw === 'string' ? JSON.parse(raw) : raw;
    expect(['Polygon', 'MultiPolygon']).toContain(g.type);
    const [lng, lat] = (g.type === 'Polygon' ? g.coordinates[0][0] : g.coordinates[0][0][0]) as [number, number];
    expect(lng).toBeGreaterThan(-90); expect(lng).toBeLessThan(-89);
    expect(lat).toBeGreaterThan(42.9); expect(lat).toBeLessThan(43.3);
    const rows = areasFromColumns(c, cfg.nameField);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.name).not.toBe('undefined');
    expect(rows[0]!.geometry.type).toMatch(/Polygon/);
    expect(rows[0]!.net_taxes_per_sqft).toBeGreaterThan(0);
  });

  it('builds a sorted address index from fact_parcels', async () => {
    const idx = addressesFromColumns(await readColumns(buf('fact_parcels-sample.parquet'), ADDRESS_COLUMNS));
    expect(idx.addr.length).toBe(40);
    expect([...idx.addr].sort()).toEqual(idx.addr);
    expect(idx.x.every((v) => v > 700000 && v < 900000)).toBe(true);
    expect(idx.parcelId.every((p) => /^\d{12}$/.test(p))).toBe(true);
    expect(idx.siteId.every((p) => /^\d{12}$/.test(p))).toBe(true);
  });

  it('drops parcels without an address', () => {
    const cols: Record<string, unknown[]> = {
      full_address: ['B St', null, '', 'A St'], parcel_id: ['1', '2', '3', '4'],
      site_parcel_id: ['1', '2', '3', '4'], x_coord: [1, 2, 3, null], y_coord: [5, 6, 7, 8],
    };
    const idx = addressesFromColumns({ n: 4, col: (k) => cols[k] });
    expect(idx.addr).toEqual(['A St', 'B St']);
    expect(idx.parcelId).toEqual(['4', '1']);
    expect(Number.isNaN(idx.x[0])).toBe(true);
  });
});

describe('site points', () => {
  const table = {
    n: 3, id: ['a', 'b', 'c'],
    x: Float64Array.from([1000, 2000, 5000]), y: Float64Array.from([1000, 1500, 1000]),
    lotSize: Float64Array.from([10000, NaN, 1e6]),
  } as unknown as Parameters<typeof sitesNear>[0];

  it('finds sites within a quarter mile (square)', () => {
    expect(sitesNear(table, 1000, 1000)).toEqual(['a', 'b']);
    expect(sitesNear(table, 5000, 1000, 100)).toEqual(['c']);
  });

  it('sizes the bbox to the lot', () => {
    expect(siteBbox(table, 0)).toEqual({ x0: 600, x1: 1400, y0: 600, y1: 1400 }); // min 400 ft
    const big = siteBbox(table, 2)!;
    expect(big.x1 - big.x0).toBe(2 * (1000 + 250));
  });
});

describe('change deltas', () => {
  it('uses neutral arrows, not color, for direction', () => {
    expect(changeDelta(0.07)?.text).toBe('▲ +7.0% vs last year');
    expect(changeDelta(-0.031)?.text).toBe('▼ −3.1% vs last year');
    expect(changeDelta(0)?.text).toBe('0.0% vs last year');
    expect(changeDelta(null)).toBeUndefined();
  });
});

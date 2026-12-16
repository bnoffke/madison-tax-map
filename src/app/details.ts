// Per-session cache of drill-down data. Every promise is memoized so a drawer,
// the full view and the minimap share one query per site.
import { bboxAround, toLocal, type Bbox } from '../data/proj';
import type { Db } from '../data/duckdb';
import type { ParcelDetail, TaxYear, YoyRow } from '../data/detail';
import type { SiteTable } from '../data/queries';

export interface SiteDetail {
  siteId: string;
  parcels: ParcelDetail[];
  yoy: Map<string, YoyRow>;
}

/** [west, south, east, north] in lng/lat. */
export type LngLatBounds = [number, number, number, number];

/** Bbox in EPSG:8193 around a clicked shape (bounds from its tile geometry, padded). */
export function bboxFromBounds(b: LngLatBounds, padFeet = 250): Bbox {
  const [x0, y0] = toLocal(b[0], b[1]);
  const [x1, y1] = toLocal(b[2], b[3]);
  return {
    x0: Math.min(x0, x1) - padFeet, x1: Math.max(x0, x1) + padFeet,
    y0: Math.min(y0, y1) - padFeet, y1: Math.max(y0, y1) + padFeet,
  };
}

/** Quarter mile, in EPSG:8193 feet. */
export const NEARBY_FT = 1320;

/**
 * Site ids whose point lies within `ft` of (x, y) (a square, like the old bbox
 * query), from the in-memory site table: no query.
 */
export function sitesNear(s: SiteTable, x: number, y: number, ft = NEARBY_FT): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.n; i++) {
    const dx = s.x[i]! - x, dy = s.y[i]! - y;
    if (dx >= -ft && dx <= ft && dy >= -ft && dy <= ft) out.push(s.id[i]!);
  }
  return out;
}

/** Bbox around a site's point, wide enough for its whole lot (parcel points sit inside it). */
export function siteBbox(s: SiteTable, i: number): Bbox | null {
  const x = s.x[i]!, y = s.y[i]!;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const lot = s.lotSize[i]!;
  const r = Math.max(400, (Number.isFinite(lot) && lot > 0 ? Math.sqrt(lot) : 0) + 250);
  return { x0: x - r, x1: x + r, y0: y - r, y1: y + r };
}

export function createDetails(db: () => Promise<Db>, year: () => number, siteTable: () => SiteTable | null = () => null) {
  const sites = new Map<string, Promise<SiteDetail>>();
  const bboxes = new Map<string, Bbox>();
  const histories = new Map<string, Promise<TaxYear[]>>();
  const nearby = new Map<string, Promise<string[]>>();
  const q = () => import('../data/detail');
  const indexOf = new Map<SiteTable, Map<string, number>>();
  const siteIndex = (id: string): [SiteTable, number] | null => {
    const s = siteTable();
    if (!s) return null;
    let m = indexOf.get(s);
    if (!m) { m = new Map(s.id.map((v, i) => [v, i])); indexOf.set(s, m); }
    const i = m.get(id);
    return i === undefined ? null : [s, i];
  };
  /** Best known bbox: the site's own point (web assets), else a click/search hint. */
  const bboxFor = (siteId: string): Bbox | null => {
    const hit = siteIndex(siteId);
    return (hit && siteBbox(hit[0], hit[1])) ?? bboxes.get(siteId) ?? null;
  };
  const expected = (siteId: string): number | null => {
    const hit = siteIndex(siteId);
    return hit ? hit[0].np[hit[1]]! : null;
  };

  return {
    /** Remember where a site is (from a click), so its queries can use a bbox. */
    hint(siteId: string, bounds: LngLatBounds) {
      bboxes.set(siteId, bboxFromBounds(bounds));
    },
    hintPoint(siteId: string, x: number, y: number) {
      if (!bboxes.has(siteId)) bboxes.set(siteId, { x0: x - 400, x1: x + 400, y0: y - 400, y1: y + 400 });
    },
    site(siteId: string): Promise<SiteDetail> {
      let p = sites.get(siteId);
      if (!p) {
        p = (async () => {
          const [d, m] = await Promise.all([db(), q()]);
          performance.mark(`detail:${siteId}:start`);
          const parcels = await m.sitesParcels(d, year(), siteId, bboxFor(siteId), expected(siteId));
          const yoyRows = await m.siteYoy(d, year(), siteId);
          performance.mark(`detail:${siteId}:end`);
          const first = parcels.find((p) => p.x != null && p.y != null);
          if (first && !bboxes.has(siteId)) bboxes.set(siteId, { x0: first.x! - 400, x1: first.x! + 400, y0: first.y! - 400, y1: first.y! + 400 });
          return { siteId, parcels, yoy: new Map(yoyRows.map((r) => [r.parcel_id, r])) };
        })();
        p.catch(() => sites.delete(siteId));
        sites.set(siteId, p);
      }
      return p;
    },
    async parcel(parcelId: string): Promise<ParcelDetail | null> {
      const [d, m] = await Promise.all([db(), q()]);
      return m.parcelById(d, year(), parcelId);
    },
    history(parcelIds: string[]): Promise<TaxYear[]> {
      const key = [...parcelIds].sort().join(',');
      let p = histories.get(key);
      if (!p) {
        p = Promise.all([db(), q()]).then(([d, m]) => m.taxHistory(d, parcelIds));
        p.catch(() => histories.delete(key));
        histories.set(key, p);
      }
      return p;
    },
    /** Sites within ~1/4 mile (1,320 ft) of a point in EPSG:8193. */
    nearby(siteId: string, x: number, y: number): Promise<string[]> {
      const s = siteTable();
      if (s && s.n && Number.isFinite(s.x[0]!)) return Promise.resolve(sitesNear(s, x, y));
      let p = nearby.get(siteId);
      if (!p) {
        const b = { x0: x - NEARBY_FT, x1: x + NEARBY_FT, y0: y - NEARBY_FT, y1: y + NEARBY_FT };
        p = Promise.all([db(), q()]).then(([d, m]) => m.sitesInBbox(d, year(), b));
        p.catch(() => nearby.delete(siteId));
        nearby.set(siteId, p);
      }
      return p;
    },
  };
}

export type Details = ReturnType<typeof createDetails>;
export { bboxAround };

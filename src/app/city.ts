// In-memory city data: the site table, lookups, color ranges and filters.
import type { MetricKey } from '../config/metrics';
import type { SiteTable } from '../data/queries';
import { clipRange, type Range } from '../map/color-scale';
import type { Filters } from '../state/store';

/** Property class/use pairs with fewer sites than this are not offered as filters (as in Streamlit). */
const MIN_FILTER_COUNT = 50;

export class City {
  readonly sites: SiteTable;
  readonly index = new Map<string, number>();
  /** 1 when the site pays tax and has value (Streamlit's net_taxes > 0 and total > 0). */
  readonly taxed: Uint8Array;
  /** 1 when filtered out by the current filters. */
  readonly out: Uint8Array;
  private siteRanges = new Map<MetricKey, Range | null>();
  private filterableUses: Set<string>;

  constructor(sites: SiteTable) {
    this.sites = sites;
    this.taxed = new Uint8Array(sites.n);
    this.out = new Uint8Array(sites.n);
    const pairCounts = new Map<string, number>();
    for (let i = 0; i < sites.n; i++) {
      this.index.set(sites.id[i]!, i);
      this.taxed[i] = sites.netTaxes[i]! > 0 && sites.totalValue[i]! > 0 ? 1 : 0;
      const k = `${sites.cls[i]}\u0000${sites.use[i]}`;
      pairCounts.set(k, (pairCounts.get(k) ?? 0) + 1);
    }
    this.filterableUses = new Set([...pairCounts].filter(([, c]) => c >= MIN_FILTER_COUNT).map(([k]) => k));
  }

  metricValues(key: MetricKey): Float64Array | null {
    return key === 'nt' || key === 'lv' || key === 'ai' ? this.sites[key] : null;
  }

  private sorted = new Map<MetricKey, Float64Array>();

  /** Share of taxed sites (0..1) with a value at or below v, citywide (ignores filters). */
  percentileOf(key: MetricKey, v: number | null | undefined): number | null {
    if (v == null || !Number.isFinite(v)) return null;
    let xs = this.sorted.get(key);
    if (!xs) {
      const vals = this.metricValues(key);
      if (!vals) return null;
      const tmp: number[] = [];
      for (let i = 0; i < vals.length; i++) if (this.taxed[i] && Number.isFinite(vals[i]!)) tmp.push(vals[i]!);
      xs = Float64Array.from(tmp).sort();
      this.sorted.set(key, xs);
    }
    let lo = 0, hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid]! <= v) lo = mid + 1; else hi = mid;
    }
    return xs.length ? lo / xs.length : null;
  }

  /** p2/p98 over taxed sites that pass the filters. */
  siteRange(key: MetricKey): Range | null {
    if (this.siteRanges.has(key)) return this.siteRanges.get(key)!;
    const v = this.metricValues(key);
    const r = v ? clipRange(v, (i) => this.taxed[i] === 1 && this.out[i] === 0) : null;
    this.siteRanges.set(key, r);
    return r;
  }

  // ---- filters ------------------------------------------------------------

  private passes(i: number, f: Filters, skip?: keyof Filters): boolean {
    const s = this.sites;
    if (skip !== 'ap' && f.ap.length && !f.ap.includes(s.ap[i] ?? '')) return false;
    if (skip !== 'ad' && f.ad.length && !f.ad.includes(s.ad[i] ?? '')) return false;
    if (skip !== 'pc' && f.pc && s.cls[i] !== f.pc) return false;
    if (skip !== 'pu' && f.pu && s.use[i] !== f.pu) return false;
    return true;
  }

  /**
   * Recompute filtered-out flags. Returns indices whose flag changed so the map
   * only updates those features.
   */
  applyFilters(f: Filters): number[] {
    const changed: number[] = [];
    for (let i = 0; i < this.sites.n; i++) {
      const o = this.passes(i, f) ? 0 : 1;
      if (o !== this.out[i]) {
        this.out[i] = o;
        changed.push(i);
      }
    }
    if (changed.length) this.siteRanges.clear();
    return changed;
  }

  /** Cascading options, like get_filtered_options: each list honors the other filters. */
  filterOptions(f: Filters): { ap: string[]; ad: string[]; pc: string[]; pu: string[] } {
    const sets = { ap: new Set<string>(), ad: new Set<string>(), pc: new Set<string>(), pu: new Set<string>() };
    const s = this.sites;
    for (let i = 0; i < s.n; i++) {
      const cls = s.cls[i], use = s.use[i], ap = s.ap[i], ad = s.ad[i];
      if (!cls || !use || !ap || !ad) continue;
      if (!this.filterableUses.has(`${cls}\u0000${use}`)) continue;
      if (this.passes(i, f, 'ap')) sets.ap.add(ap);
      if (this.passes(i, f, 'ad')) sets.ad.add(ad);
      if (this.passes(i, f, 'pc')) sets.pc.add(cls);
      if (this.passes(i, f, 'pu')) sets.pu.add(use);
    }
    const sorted = (x: Set<string>) => [...x].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return { ap: sorted(sets.ap), ad: sorted(sets.ad), pc: sorted(sets.pc), pu: sorted(sets.pu) };
  }

  /** Drop filter values that no longer exist, in cascade order (sanitize_parcel_filters). */
  sanitize(f: Filters): Filters {
    let out: Filters = { ap: [], ad: [], pc: null, pu: null };
    const o1 = this.filterOptions(out);
    out = { ...out, ap: f.ap.filter((v) => o1.ap.includes(v)) };
    const o2 = this.filterOptions(out);
    out = { ...out, ad: f.ad.filter((v) => o2.ad.includes(v)) };
    const o3 = this.filterOptions(out);
    out = { ...out, pc: f.pc && o3.pc.includes(f.pc) ? f.pc : null };
    const o4 = this.filterOptions(out);
    out = { ...out, pu: f.pu && o4.pu.includes(f.pu) ? f.pu : null };
    return out;
  }

  filteredCount(): number {
    let c = 0;
    for (let i = 0; i < this.out.length; i++) if (this.out[i] === 0) c++;
    return c;
  }
}

export function hasFilters(f: Filters): boolean {
  return f.ap.length > 0 || f.ad.length > 0 || !!f.pc || !!f.pu;
}

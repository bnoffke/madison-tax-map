// Area overlay rows (area plans, alder districts), loaded independently of sites.
import { METRIC_VALUE_FIELD, type MetricKey } from '../config/metrics';
import type { AreaOverlay } from '../config/overlays';
import type { AreaRow } from '../data/queries';
import { clipRange, type Range } from '../map/color-scale';

export class Areas {
  private rows: Partial<Record<AreaOverlay, AreaRow[]>> = {};

  set(overlay: AreaOverlay, rows: AreaRow[]): void {
    this.rows[overlay] = rows;
  }

  get(overlay: AreaOverlay): AreaRow[] | undefined {
    return this.rows[overlay];
  }

  find(overlay: AreaOverlay, name: string): AreaRow | undefined {
    return this.rows[overlay]?.find((a) => a.name === name);
  }

  range(overlay: AreaOverlay, key: MetricKey): Range | null {
    const rows = this.rows[overlay];
    if (!rows) return null;
    const field = METRIC_VALUE_FIELD[key];
    return clipRange(rows.map((r) => (r[field] as number | null) ?? NaN));
  }
}

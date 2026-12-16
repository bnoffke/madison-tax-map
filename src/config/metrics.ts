// Map metrics and comparison metrics, ported from pages/parcel_map.py.

export type Format = 'currency' | 'currency0' | 'number' | 'area' | 'percent';

export interface MapMetric {
  /** Short key used in feature-state and URLs' internal state. */
  key: MetricKey;
  label: string;
  /** Column name; also the `metric=` URL value (compatible with the Streamlit app). */
  column: string;
  format: Format;
  decimals: number;
  /** Only available on aggregate overlays (area plans, alder districts). */
  aggregateOnly: boolean;
  blurb: string;
}

export type MetricKey = 'nt' | 'lv' | 'ai' | 'ts' | 'vp' | 'pv';

export const METRICS: readonly MapMetric[] = [
  {
    key: 'nt', label: 'Net taxes per sq ft', column: 'net_taxes_per_sqft_lot',
    format: 'currency', decimals: 2, aggregateOnly: false,
    blurb: 'Property taxes paid for each square foot of land.',
  },
  {
    key: 'lv', label: 'Land value per sq ft', column: 'land_value_per_sqft_lot',
    format: 'currency', decimals: 2, aggregateOnly: false,
    blurb: 'Assessed land value for each square foot of lot.',
  },
  {
    key: 'ai', label: 'Land value alignment index', column: 'land_value_alignment_index',
    format: 'number', decimals: 2, aggregateOnly: false,
    blurb: 'Share of citywide value vs. share of citywide land value. Below 1 suggests underused land.',
  },
  {
    key: 'ts', label: 'Taxes per city street sq ft', column: 'taxes_per_city_maint_street_sqft',
    format: 'currency', decimals: 2, aggregateOnly: true,
    blurb: 'Tax revenue per square foot of city-maintained street.',
  },
  {
    key: 'vp', label: 'Vehicle pavement per dwelling unit', column: 'vehicle_surface_area_per_dwelling_unit',
    format: 'area', decimals: 0, aggregateOnly: true,
    blurb: 'Parking, driveways, streets and alleys per home.',
  },
  {
    key: 'pv', label: 'People space per 100 sq ft vehicle pavement', column: 'people_to_vehicle_surface_ratio_pct',
    format: 'number', decimals: 1, aggregateOnly: true,
    blurb: 'Sidewalks and plazas relative to vehicle pavement. Above 100 means more space for people.',
  },
];

export const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m])) as Record<MetricKey, MapMetric>;
export const METRIC_BY_COLUMN = Object.fromEntries(METRICS.map((m) => [m.column, m])) as Record<string, MapMetric>;
export const DEFAULT_METRIC: MetricKey = 'nt';
export const SITE_METRIC_KEYS: readonly MetricKey[] = METRICS.filter((m) => !m.aggregateOnly).map((m) => m.key);

/** Comparison table rows — COMPARISON_METRICS. `key` names a field on FeatureValues. */
export interface ComparisonMetric {
  label: string;
  key: keyof FeatureValues;
  format: Format;
  decimals: number;
  aggregateOnly: boolean;
}

/** Normalized values for one feature (site or aggregate area). */
export interface FeatureValues {
  total_value: number | null;
  land_value: number | null;
  improvement_value: number | null;
  lot_size: number | null;
  net_taxes: number | null;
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

export const COMPARISON_METRICS: readonly ComparisonMetric[] = [
  { label: 'Total value', key: 'total_value', format: 'currency0', decimals: 0, aggregateOnly: false },
  { label: 'Land value', key: 'land_value', format: 'currency0', decimals: 0, aggregateOnly: false },
  { label: 'Lot size', key: 'lot_size', format: 'area', decimals: 0, aggregateOnly: false },
  { label: 'Net taxes', key: 'net_taxes', format: 'currency0', decimals: 0, aggregateOnly: false },
  { label: 'Net taxes / sq ft', key: 'net_taxes_per_sqft', format: 'currency', decimals: 2, aggregateOnly: false },
  { label: 'Taxes / city street sq ft', key: 'taxes_per_city_street_sqft', format: 'currency', decimals: 2, aggregateOnly: true },
  { label: 'Land value / sq ft', key: 'land_value_per_sqft', format: 'currency', decimals: 2, aggregateOnly: false },
  { label: 'Alignment index', key: 'alignment_index', format: 'number', decimals: 2, aggregateOnly: false },
  { label: 'Vehicle pavement / DU', key: 'vehicle_surface_per_du', format: 'area', decimals: 0, aggregateOnly: true },
  { label: 'People sq ft / 100 sq ft vehicle', key: 'people_to_vehicle_ratio_pct', format: 'number', decimals: 1, aggregateOnly: true },
];

/** Maps a metric key to the FeatureValues field holding it. */
export const METRIC_VALUE_FIELD: Record<MetricKey, keyof FeatureValues> = {
  nt: 'net_taxes_per_sqft',
  lv: 'land_value_per_sqft',
  ai: 'alignment_index',
  ts: 'taxes_per_city_street_sqft',
  vp: 'vehicle_surface_per_du',
  pv: 'people_to_vehicle_ratio_pct',
};

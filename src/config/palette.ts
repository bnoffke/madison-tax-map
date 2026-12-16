// Data palettes carried over unchanged from the Streamlit app
// (~/madison_tax_parcel_explorer). Brand/UI colors live in theme.css.

/** Reversed magma, (position, rgb) — pages/parcel_map.py MAGMA_STOPS. */
export const MAGMA_STOPS: ReadonlyArray<readonly [number, readonly [number, number, number]]> = [
  [0.0, [252, 253, 191]],
  [0.25, [252, 143, 89]],
  [0.5, [183, 55, 121]],
  [0.75, [82, 22, 108]],
  [1.0, [0, 0, 4]],
];

export const MAGMA_CSS = MAGMA_STOPS.map(([, [r, g, b]]) => `rgb(${r},${g},${b})`);

/** Missing / no data (Streamlit used gray @ alpha 100/255). */
export const MISSING_COLOR = 'rgba(128,128,128,0.39)';

/** Group comparison outline colors — components/maplibre_parcel_map.py SELECTION_COLORS. */
export const GROUP_COLORS = { group1: '#00FFFF', group2: '#39FF14' } as const;

/** Tax source chart colors — pages/parcel_explorer.py create_tax_sources_chart. */
export const TAX_SOURCE_COLORS: Record<string, string> = {
  City: '#1f77b4',
  School: '#2ca02c',
  County: '#ff7f0e',
  MATC: '#d62728',
};

/** Assessed value chart colors — create_assessed_value_trend_chart. */
export const VALUE_TYPE_COLORS: Record<string, string> = {
  Total: '#1f77b4',
  Land: '#2ca02c',
  Improvement: '#ff7f0e',
};

/** Single-line trend charts (create_trend_chart). */
export const TREND_COLOR = '#1f77b4';

/**
 * First-paint colors by property_class (from the tile attribute) before metrics
 * arrive. Muted so the switch to magma reads as "data arrived", not a flash.
 */
export const CLASS_COLORS: Record<string, string> = {
  Residential: '#d9d4c7',
  Commercial: '#c9c2d6',
  Manufacturing: '#c4cdd6',
  Exempt: '#e4e2dc',
};
export const CLASS_COLOR_AG = '#d6dcc8';
export const CLASS_COLOR_OTHER = '#dedad2';

/** Flag-derived accents used on the map itself. */
export const SELECT_HALO = '#FFCC33';
export const SELECT_CASING = '#111418';

// Overlay definitions, ported from OVERLAY_TYPES in pages/parcel_map.py.

export type AreaOverlay = 'area_plans' | 'alder_districts';
export type OverlayId = AreaOverlay | 'parcels';
/** What the user picked: auto switches between an area overlay and parcels by zoom. */
export type OverlayMode = 'auto' | OverlayId;

export interface AreaOverlayConfig {
  id: AreaOverlay;
  label: string;
  singular: string;
  table: string;
  nameField: string;
}

export const AREA_OVERLAYS: Record<AreaOverlay, AreaOverlayConfig> = {
  area_plans: {
    id: 'area_plans', label: 'Area plans', singular: 'Area plan',
    table: 'gold.fact_area_plans', nameField: 'area_plan_name',
  },
  alder_districts: {
    id: 'alder_districts', label: 'Alder districts', singular: 'District',
    table: 'gold.fact_alder_districts', nameField: 'alder_district_name',
  },
};

export const OVERLAY_LABELS: Record<OverlayId, string> = {
  area_plans: 'Area plans',
  alder_districts: 'Alder districts',
  parcels: 'Parcels',
};

export const OVERLAY_MODES: readonly OverlayMode[] = ['auto', 'area_plans', 'alder_districts', 'parcels'];
export const DEFAULT_MODE: OverlayMode = 'auto';
export const DEFAULT_AREA: AreaOverlay = 'area_plans';

/**
 * Zoom where sites start to draw unless parcels are pinned, and the auto cross-fade
 * window. The sites tiles themselves start lower (manifest minzoom) so pinned
 * parcels can show citywide; the layers' own minzoom keeps those tiles unfetched
 * in the other modes.
 */
export const SITES_MINZOOM = 12;
export const FADE_START = 12;
export const FADE_END = 12.7;

export const MADISON_CENTER: [number, number] = [-89.4012, 43.0731];
export const MADISON_BOUNDS: [[number, number], [number, number]] = [[-89.95, 42.85], [-88.95, 43.3]];

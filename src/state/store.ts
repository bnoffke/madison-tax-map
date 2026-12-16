// A tiny typed store: one state object, shallow-merged updates, subscribers
// notified synchronously with the previous state so they can diff cheaply.
import { DEFAULT_METRIC, type MetricKey } from '../config/metrics';
import { DEFAULT_AREA, DEFAULT_MODE, type AreaOverlay, type OverlayId, type OverlayMode } from '../config/overlays';

export interface Filters {
  ap: string[];
  ad: string[];
  pc: string | null;
  pu: string | null;
}

export type Selection =
  | { kind: 'site'; siteId: string; parcelId: string | null }
  | { kind: 'area'; overlay: AreaOverlay; name: string };

export interface ComparePick {
  overlay: OverlayId;
  /** site_parcel_id, or the area name */
  id: string;
}

export interface CompareState {
  mode: 'pair' | 'group';
  /** pairwise picks (max 2) */
  pair: ComparePick[];
  /** group mode */
  group1: ComparePick[];
  group2: ComparePick[];
  /** which group clicks go to, or null when both are confirmed */
  active: 'group1' | 'group2' | null;
  open: boolean;
}

export interface AppState {
  mode: OverlayMode;
  /** The area overlay used when mode is auto (zoomed out). */
  area: AreaOverlay;
  metric: MetricKey;
  filters: Filters;
  selection: Selection | null;
  /** Full parcel view open. */
  full: boolean;
  compare: CompareState | null;
}

export const initialState: AppState = {
  mode: DEFAULT_MODE,
  area: DEFAULT_AREA,
  metric: DEFAULT_METRIC,
  filters: { ap: [], ad: [], pc: null, pu: null },
  selection: null,
  full: false,
  compare: null,
};

type Listener = (state: AppState, prev: AppState) => void;

export function createStore(init: AppState) {
  let state = init;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
      const prev = state;
      const p = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...p };
      for (const l of listeners) l(state, prev);
    },
    subscribe(l: Listener): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export type Store = ReturnType<typeof createStore>;

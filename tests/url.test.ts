import { describe, expect, it } from 'vitest';
import { initialState, type AppState } from '../src/state/store';
import { decode, encode } from '../src/state/url';

const full = (p: Partial<AppState>): AppState => ({ ...initialState, ...p });

describe('url', () => {
  it('reads old Streamlit share links', () => {
    const d = decode('?ov=alder_districts&metric=land_value_per_sqft_lot&ap=Downtown&ap=Downtown&pc=Residential');
    expect(d.mode).toBe('alder_districts');
    expect(d.metric).toBe('lv');
    expect(d.filters).toEqual({ ap: ['Downtown'], ad: [], pc: 'Residential', pu: null });
  });

  it('drops aggregate-only metrics on a parcels link', () => {
    expect(decode('?ov=parcels&metric=vehicle_surface_area_per_dwelling_unit').metric).toBe('nt');
    expect(decode('?ov=alder_districts&metric=vehicle_surface_area_per_dwelling_unit').metric).toBe('vp');
  });

  it('ignores junk', () => {
    expect(decode('?ov=streets&metric=nope&area=x')).toEqual({});
  });

  it('round-trips selections and the full view', () => {
    const cases: AppState[] = [
      full({ selection: { kind: 'site', siteId: '080924400635', parcelId: null }, full: true }),
      full({ selection: { kind: 'site', siteId: '080924400635', parcelId: '080924443023' }, full: false }),
      full({ selection: { kind: 'area', overlay: 'alder_districts', name: 'District 4' }, mode: 'alder_districts', metric: 'vp' }),
      full({ selection: { kind: 'area', overlay: 'area_plans', name: 'Downtown' }, area: 'alder_districts' }),
      full({ filters: { ap: ['A', 'B'], ad: ['District 2'], pc: 'Commercial', pu: 'Apartments' } }),
    ];
    for (const s of cases) {
      const back = { ...initialState, ...decode(`?${encode(s).toString()}`) };
      expect(back.selection).toEqual(s.selection);
      expect(back.full).toBe(s.full);
      expect(back.mode).toBe(s.mode);
      expect(back.metric).toBe(s.metric);
      expect(back.filters).toEqual(s.filters);
    }
  });

  it('accepts a bare parcel link (site resolved later)', () => {
    expect(decode('?parcel=070923212248').selection).toEqual({ kind: 'site', siteId: '', parcelId: '070923212248' });
  });
});

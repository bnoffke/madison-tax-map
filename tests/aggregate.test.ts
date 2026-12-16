import { describe, expect, it } from 'vitest';
import type { FeatureValues } from '../src/config/metrics';
import { aggregate } from '../src/ui/compare';

const f = (o: Partial<FeatureValues>): FeatureValues => ({
  total_value: null, land_value: null, improvement_value: null, lot_size: null, net_taxes: null,
  net_taxes_per_sqft: null, land_value_per_sqft: null, alignment_index: null,
  taxes_per_city_street_sqft: null, vehicle_surface_per_du: null, people_to_vehicle_ratio_pct: null,
  total_people_surface: null, total_vehicle_surface: null, total_dwelling_units: null, ...o,
});

describe('aggregate (calculateGroupAggregate port)', () => {
  it('is null for an empty group', () => {
    expect(aggregate([])).toBeNull();
  });

  it('derives ratios from sums, not means of ratios', () => {
    const a = aggregate([
      f({ total_value: 300, land_value: 100, lot_size: 10, net_taxes: 20, alignment_index: 2 }),
      f({ total_value: 700, land_value: 300, lot_size: 90, net_taxes: 30, alignment_index: 1 }),
    ])!;
    expect(a.count).toBe(2);
    expect(a.total_value).toBe(1000);
    expect(a.net_taxes_per_sqft).toBeCloseTo(50 / 100);
    expect(a.land_value_per_sqft).toBeCloseTo(400 / 100);
    // land-value weighted: (2*100 + 1*300) / 400
    expect(a.alignment_index).toBeCloseTo(1.25);
  });

  it('computes surface metrics from summed components', () => {
    const a = aggregate([
      f({ total_people_surface: 10, total_vehicle_surface: 100, total_dwelling_units: 4 }),
      f({ total_people_surface: 30, total_vehicle_surface: 100, total_dwelling_units: 1 }),
    ])!;
    expect(a.vehicle_surface_per_du).toBeCloseTo(200 / 5);
    expect(a.people_to_vehicle_ratio_pct).toBeCloseTo(20);
  });

  it('treats missing values as zero and guards zero denominators', () => {
    const a = aggregate([f({}), f({ net_taxes: 5 })])!;
    expect(a.net_taxes).toBe(5);
    expect(a.net_taxes_per_sqft).toBe(0);
    expect(a.alignment_index).toBe(0);
    expect(a.vehicle_surface_per_du).toBe(0);
    expect(a.people_to_vehicle_ratio_pct).toBe(0);
    expect(a.taxes_per_city_street_sqft).toBeNull();
  });
});

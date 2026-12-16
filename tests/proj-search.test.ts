import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { bboxAround, toLngLat, toLocal } from '../src/data/proj';
import { allTokensPresent, searchIndex } from '../src/ui/search';
import type { AddressIndex } from '../src/data/queries';
import { frameZoom } from '../src/ui/parcel-view';

describe('proj (EPSG:8193, US feet)', () => {
  // Ground truth from fact_parcels x_coord/y_coord vs the published centroids.
  const pts: Array<[number, number, number, number]> = [
    [826450.28664968, 509901.33289378, -89.36433746552645, 43.14895415423447],
    [788099.22425769, 473494.44871735, -89.50789663340277, 43.04905419781038],
  ];
  // The reference lng/lat came from a full-PROJ transform that applies the
  // NAD83(2011) -> WGS84 datum shift (~0.5 m east, ~0.9 m north here); proj4's
  // towgs84=0 skips it. A metre is far below what the map or bbox queries need.
  const metres = (a: [number, number], lng: number, lat: number) =>
    Math.hypot((a[0] - lng) * 111320 * Math.cos((lat * Math.PI) / 180), (a[1] - lat) * 110540);
  it('converts parcel x/y to lng/lat within the datum shift', () => {
    for (const [x, y, lng, lat] of pts) expect(metres(toLngLat(x, y), lng, lat)).toBeLessThan(1.5);
  });
  it('matches proj4 across the city extent', () => {
    const ref = proj4('EPSG:4326', '+proj=lcc +lat_1=43.0695160375 +lat_0=43.0695160375 +lon_0=-89.4222222222222 ' +
      '+k_0=1.0000384786 +x_0=247193.294386589 +y_0=146591.989636779 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs');
    for (let x = 770_000; x <= 862_000; x += 23_000) {
      for (let y = 455_000; y <= 519_000; y += 16_000) {
        const [lng, lat] = toLngLat(x, y);
        const [rl, rt] = ref.inverse([x, y]) as [number, number];
        expect(Math.abs(lng - rl)).toBeLessThan(1e-9);
        expect(Math.abs(lat - rt)).toBeLessThan(1e-9);
        const [fx, fy] = ref.forward([lng, lat]) as [number, number];
        const [ox, oy] = toLocal(lng, lat);
        expect(Math.abs(ox - fx)).toBeLessThan(1e-4);
        expect(Math.abs(oy - fy)).toBeLessThan(1e-4);
      }
    }
  });
  it('round-trips', () => {
    for (const [x, y] of pts) {
      const [x2, y2] = toLocal(...toLngLat(x, y));
      expect(x2).toBeCloseTo(x, 3);
      expect(y2).toBeCloseTo(y, 3);
    }
  });
  it('builds a bbox in feet', () => {
    const [x, y, lng, lat] = pts[0]!;
    const b = bboxAround(lng, lat, 600);
    expect(Math.abs(b.x0 - (x - 600))).toBeLessThan(5);
    expect(Math.abs(b.y1 - (y + 600))).toBeLessThan(5);
    expect(b.x1 - b.x0).toBeCloseTo(1200, 6);
  });
});

describe('address search', () => {
  const addr = ['91 Golf Pkwy', '215 N Frances St', '602 W Washington Ave', '1602 Washington Ave', '102 W Gorham St', 'W Washington Ave Garage'];
  const idx: AddressIndex = {
    addr, parcelId: addr.map((_, i) => `p${i}`), siteId: addr.map((_, i) => `s${i}`),
    x: addr.map(() => 0), y: addr.map(() => 0),
  } as unknown as AddressIndex;
  const lower = addr.map((a) => a.toLowerCase());

  it('requires tokens in order', () => {
    expect(allTokensPresent('602 w washington ave', ['602', 'wash'])).toBe(true);
    expect(allTokensPresent('602 w washington ave', ['wash', '602'])).toBe(false);
  });
  it('ranks prefix matches first', () => {
    expect(searchIndex(idx, lower, 'w wash').map((h) => h.addr)).toEqual(['W Washington Ave Garage', '602 W Washington Ave']);
    // substring tokens: "1602 washington" also contains "602" then "wash"
    expect(searchIndex(idx, lower, '602 wash').map((h) => h.addr)).toEqual(['602 W Washington Ave', '1602 Washington Ave']);
    expect(searchIndex(idx, lower, '602 w wash').map((h) => h.addr)).toEqual(['602 W Washington Ave']);
  });
  it('needs two characters', () => {
    expect(searchIndex(idx, lower, 'w')).toEqual([]);
  });
});

describe('frameZoom', () => {
  it('zooms out for bigger lots and stays within bounds', () => {
    expect(frameZoom(2_500, 326)).toBeGreaterThan(frameZoom(776_674, 326));
    expect(frameZoom(776_674, 326)).toBeCloseTo(14.5, 1);
    expect(frameZoom(10, 326)).toBe(17.2);
    expect(frameZoom(NaN, 326)).toBe(16.5);
  });
});

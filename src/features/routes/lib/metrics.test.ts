import { describe, expect, test } from 'vitest';

import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import { DASH } from '../../../shared/lib/units';
import { emptyDraft } from './draft';
import { haversineM } from './geo';
import { draftMetrics, metricItems, savedRouteMetrics } from './metrics';

const A = { lat: 0, lon: 0 };
const B = { lat: 0.01, lon: 0 };
const C = { lat: 0.01, lon: 0.01 };

describe('savedRouteMetrics', () => {
  test('reads the stored totals and counts the points', () => {
    const route = {
      sport: 'running',
      distanceM: 5600,
      ascentM: 40,
      descentM: 35,
      points: [
        { lat: 0, lon: 0, distanceM: 0, altitudeM: null },
        { lat: 0, lon: 0.05, distanceM: 5600, altitudeM: null },
      ],
    } as SavedRoute;
    expect(savedRouteMetrics(route)).toEqual({
      distanceM: 5600,
      ascentM: 40,
      descentM: 35,
      pointCount: 2,
      estimatedTimeS: 2000,
    });
  });
});

describe('draftMetrics', () => {
  test('straight lines: haversine distance, no elevation, one point per waypoint', () => {
    const metrics = draftMetrics({ ...emptyDraft(), sport: 'cycling', waypoints: [A, B, C] });
    const distanceM = haversineM(A, B) + haversineM(B, C);
    expect(metrics).toEqual({
      distanceM,
      ascentM: null,
      descentM: null,
      pointCount: 3,
      estimatedTimeS: Math.round(distanceM / 5.55),
    });
  });

  test('a snapped plan uses the planned totals and points', () => {
    const metrics = draftMetrics({
      ...emptyDraft(),
      sport: 'hiking',
      waypoints: [A, B],
      planned: {
        points: [
          { lat: 0, lon: 0, distanceM: 0, altitudeM: 1 },
          { lat: 0.005, lon: 0, distanceM: 600, altitudeM: 2 },
          { lat: 0.01, lon: 0, distanceM: 1100, altitudeM: 3 },
        ],
        distanceM: 1100,
        ascentM: 2,
        descentM: 0,
        bounds: { minLat: 0, maxLat: 0.01, minLon: 0, maxLon: 0 },
        estimatedTimeS: 1000,
        elevationAvailable: true,
      },
    });
    expect(metrics).toEqual({
      distanceM: 1100,
      ascentM: 2,
      descentM: 0,
      pointCount: 3,
      estimatedTimeS: 1000,
    });
  });
});

describe('metricItems', () => {
  test('formats km, whole metres, a point count and h:mm', () => {
    expect(
      metricItems({
        distanceM: 12_345,
        ascentM: 1234.4,
        descentM: 0,
        pointCount: 4321,
        estimatedTimeS: 3720,
      }),
    ).toEqual([
      { value: '12.3 km', label: 'Distance' },
      { value: '1,234 m', label: 'Ascent' },
      { value: '0 m', label: 'Descent' },
      { value: '4,321', label: 'Points' },
      { value: '1:02', label: 'Estimated time' },
    ]);
  });

  test('shows a dash for missing elevation and for time without distance', () => {
    const items = metricItems({
      distanceM: 0,
      ascentM: null,
      descentM: null,
      pointCount: 0,
      estimatedTimeS: 0,
    });
    expect(items.map((item) => item.value)).toEqual([DASH, DASH, DASH, '0', DASH]);
  });
});

import { describe, expect, test } from 'vitest';

import {
  boundsCorners,
  estimatedTimeS,
  haversineM,
  routeSport,
  straightLineDistanceM,
} from './geo';

// One degree of a great circle on the mean Earth radius (6,371,008.8 m).
const ONE_DEGREE_M = (2 * Math.PI * 6_371_008.8) / 360;

describe('haversineM', () => {
  test('one degree of latitude is one 360th of the great circle', () => {
    expect(haversineM({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(ONE_DEGREE_M, 3);
  });

  test('one degree of longitude shrinks with the cosine of latitude', () => {
    const atSixty = haversineM({ lat: 60, lon: 10 }, { lat: 60, lon: 11 });
    expect(atSixty).toBeCloseTo(ONE_DEGREE_M * 0.5, -1);
    expect(atSixty).toBeLessThan(ONE_DEGREE_M * 0.5);
  });

  test('is zero for the same position and the same both ways', () => {
    const a = { lat: 51.5, lon: -0.12 };
    const b = { lat: 51.51, lon: -0.1 };
    expect(haversineM(a, a)).toBe(0);
    expect(haversineM(a, b)).toBeCloseTo(haversineM(b, a), 9);
  });

  test('antipodes are half the circumference', () => {
    expect(haversineM({ lat: 0, lon: 0 }, { lat: 0, lon: 180 })).toBeCloseTo(ONE_DEGREE_M * 180, 3);
  });
});

describe('straightLineDistanceM', () => {
  test('sums each leg in order', () => {
    const a = { lat: 0, lon: 0 };
    const b = { lat: 1, lon: 0 };
    const c = { lat: 1, lon: 1 };
    expect(straightLineDistanceM([a, b, c])).toBeCloseTo(haversineM(a, b) + haversineM(b, c), 6);
  });

  test('is zero for fewer than two waypoints', () => {
    expect(straightLineDistanceM([])).toBe(0);
    expect(straightLineDistanceM([{ lat: 1, lon: 1 }])).toBe(0);
  });
});

describe('routeSport and estimatedTimeS', () => {
  test('keeps route sports and maps anything else to generic', () => {
    for (const key of ['walking', 'running', 'hiking', 'cycling', 'generic']) {
      expect(routeSport(key)).toBe(key);
    }
    expect(routeSport('trail')).toBe('generic');
    expect(routeSport('')).toBe('generic');
  });

  test('divides distance by the sport default speed, rounded to whole seconds', () => {
    expect(estimatedTimeS(2800, 'running')).toBe(1000);
    expect(estimatedTimeS(1000, 'walking')).toBe(741);
    expect(estimatedTimeS(1000, 'swimming')).toBe(667);
    expect(estimatedTimeS(0, 'cycling')).toBe(0);
  });
});

test('boundsCorners gives south-west then north-east, longitude first', () => {
  expect(boundsCorners({ minLat: 1, maxLat: 2, minLon: 3, maxLon: 4 })).toEqual([
    [3, 1],
    [4, 2],
  ]);
});

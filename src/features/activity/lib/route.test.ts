import { describe, expect, test } from 'vitest';

import {
  blankStyle,
  boundsOf,
  cursorPoint,
  endPoints,
  positionAt,
  routeCoordinates,
} from './route';

// Made-up positions near 0, 0 (AGENTS.md section 5: synthetic data only).
const positions = {
  lat: [0.001, null, 0.003, 0.002],
  lon: [0.01, 0.02, null, 0.04],
};

describe('routeCoordinates', () => {
  test('gives [lon, lat] pairs and skips samples that lack either value', () => {
    expect(routeCoordinates(positions)).toEqual([
      [0.01, 0.001],
      [0.04, 0.002],
    ]);
  });

  test('is empty when the series has no positions (spec "No GPS")', () => {
    expect(routeCoordinates({})).toEqual([]);
    expect(routeCoordinates({ lat: null, lon: null })).toEqual([]);
    expect(routeCoordinates({ lat: [null], lon: [null] })).toEqual([]);
  });
});

describe('boundsOf', () => {
  test('is the south-west and north-east corners of the route', () => {
    const coords: [number, number][] = [
      [0.02, 0.003],
      [0.01, 0.005],
      [0.04, 0.001],
    ];
    expect(boundsOf(coords)).toEqual([
      [0.01, 0.001],
      [0.04, 0.005],
    ]);
  });

  test('is null for a route with no positions', () => {
    expect(boundsOf([])).toBeNull();
  });
});

describe('endPoints', () => {
  test('marks the first position as start and the last as finish (spec "Route shown")', () => {
    const coords: [number, number][] = [
      [0.01, 0.001],
      [0.02, 0.002],
      [0.03, 0.003],
    ];
    expect(endPoints(coords)).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { end: 'start' },
          geometry: { type: 'Point', coordinates: [0.01, 0.001] },
        },
        {
          type: 'Feature',
          properties: { end: 'finish' },
          geometry: { type: 'Point', coordinates: [0.03, 0.003] },
        },
      ],
    });
  });
});

describe('positionAt', () => {
  test('gives the position of the sample under the chart cursor (spec "Hover")', () => {
    expect(positionAt(positions, 3)).toEqual([0.04, 0.002]);
  });

  test('is null where the watch recorded no position (spec "Sample without a position")', () => {
    expect(positionAt(positions, 1)).toBeNull();
    expect(positionAt(positions, 2)).toBeNull();
  });

  test('is null with no cursor, an index past the end, or no positions at all', () => {
    expect(positionAt(positions, null)).toBeNull();
    expect(positionAt(positions, 4)).toBeNull();
    expect(positionAt({}, 0)).toBeNull();
  });
});

describe('cursorPoint', () => {
  test('is one point at the position, or empty to hide the marker', () => {
    expect(cursorPoint([0.01, 0.001]).features).toEqual([
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0.01, 0.001] } },
    ]);
    expect(cursorPoint(null)).toEqual({ type: 'FeatureCollection', features: [] });
  });
});

describe('blankStyle', () => {
  test('has only a background layer in the given colour, so the route draws offline', () => {
    const style = blankStyle('rgb(241, 244, 247)');
    expect(style.sources).toEqual({});
    expect(style.layers).toEqual([
      { id: 'background', type: 'background', paint: { 'background-color': 'rgb(241, 244, 247)' } },
    ]);
  });
});

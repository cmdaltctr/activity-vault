import { describe, expect, test } from 'vitest';

import type { MapColours } from '../../activity/lib/map-layers';
import {
  endsData,
  lineData,
  mapLayers,
  mapSources,
  toLngLat,
  waypointData,
  waypointFromClick,
} from './route-map';

const COLOURS: MapColours = {
  line: 'rgb(1, 1, 1)',
  casing: 'rgb(2, 2, 2)',
  background: 'rgb(3, 3, 3)',
  start: 'rgb(4, 4, 4)',
  finish: 'rgb(5, 5, 5)',
  cursor: 'rgb(6, 6, 6)',
};
const WAYPOINT = { fill: 'rgb(7, 7, 7)', text: 'rgb(8, 8, 8)', stroke: 'rgb(3, 3, 3)' };

describe('route geometry', () => {
  test('a map click becomes a waypoint with longitude wrapped into -180 to 180', () => {
    // At low zoom the map repeats, so a click can report a longitude past the date line.
    const wrapped = { lat: 51.5, lng: -179.5 };
    const click = { lat: 51.5, lng: 180.5, wrap: () => wrapped };
    expect(waypointFromClick(click)).toEqual({ lat: 51.5, lon: -179.5 });
  });

  test('puts longitude first', () => {
    expect(toLngLat([{ lat: 51, lon: -1 }])).toEqual([[-1, 51]]);
  });

  test('two positions are enough for a full line and both ends', () => {
    const coords: [number, number][] = [
      [0, 0],
      [1, 1],
    ];
    expect(lineData(coords)).toEqual({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
      ],
    });
    expect(endsData(coords)).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { end: 'start' },
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        {
          type: 'Feature',
          properties: { end: 'finish' },
          geometry: { type: 'Point', coordinates: [1, 1] },
        },
      ],
    });
  });

  test('draws a line and its two ends only from two positions', () => {
    expect(lineData([[0, 0]])).toEqual({ type: 'FeatureCollection', features: [] });
    expect(endsData([[0, 0]]).features).toEqual([]);
    const coords: [number, number][] = [
      [0, 0],
      [1, 1],
      [2, 2],
    ];
    expect(lineData(coords).features[0]?.geometry).toEqual({
      type: 'LineString',
      coordinates: coords,
    });
    expect(endsData(coords).features.map((f) => [f.properties, f.geometry.coordinates])).toEqual([
      [{ end: 'start' }, [0, 0]],
      [{ end: 'finish' }, [2, 2]],
    ]);
  });

  test('numbers the waypoints from 1 in order', () => {
    const data = waypointData([
      { lat: 1, lon: 2 },
      { lat: 3, lon: 4 },
    ]);
    expect(data.features.map((f) => [f.properties.label, f.geometry.coordinates])).toEqual([
      ['1', [2, 1]],
      ['2', [4, 3]],
    ]);
  });

  test('has one GeoJSON source each for the line, the ends and the waypoints', () => {
    const empty = { type: 'FeatureCollection', features: [] };
    expect(mapSources([[0, 0]], [])).toEqual({
      route: { type: 'geojson', data: empty },
      ends: { type: 'geojson', data: empty },
      waypoints: { type: 'geojson', data: empty },
    });
    expect(endsData([])).toEqual(empty);
    expect(waypointData([{ lat: 1, lon: 2 }])).toEqual({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { label: '1' },
          geometry: { type: 'Point', coordinates: [2, 1] },
        },
      ],
    });
  });
});

describe('mapLayers', () => {
  test('draws the casing under the sport line, then ends and waypoints, without a cursor', () => {
    const ids = mapLayers(COLOURS, WAYPOINT, true).map((layer) => layer.id);
    expect(ids).toEqual([
      'route-casing',
      'route-line',
      'route-ends',
      'waypoint-discs',
      'waypoint-labels',
    ]);
  });

  test('leaves out the numbers when the style has no glyphs', () => {
    const ids = mapLayers(COLOURS, WAYPOINT, false).map((layer) => layer.id);
    expect(ids).not.toContain('waypoint-labels');
    expect(ids).toContain('waypoint-discs');
  });

  test('draws waypoints as token-coloured discs with always-visible numbers', () => {
    const layers = mapLayers(COLOURS, WAYPOINT, true);
    expect(layers.find((l) => l.id === 'waypoint-discs')).toEqual({
      id: 'waypoint-discs',
      type: 'circle',
      source: 'waypoints',
      paint: {
        'circle-radius': 9,
        'circle-color': WAYPOINT.fill,
        'circle-stroke-width': 2,
        'circle-stroke-color': WAYPOINT.stroke,
      },
    });
    expect(layers.find((l) => l.id === 'waypoint-labels')).toEqual({
      id: 'waypoint-labels',
      type: 'symbol',
      source: 'waypoints',
      layout: {
        'text-field': ['get', 'label'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 11,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': WAYPOINT.text },
    });
  });
});

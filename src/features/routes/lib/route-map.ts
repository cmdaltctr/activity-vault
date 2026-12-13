// GeoJSON data and layers for the Routes page map (design D8): the route line and its ends
// reuse the activity map's layers; numbered waypoint markers are added while building.
// Colours come in as plain values read from Astryx tokens. Pure, so tested without WebGL.
import type { GeoJSONSourceSpecification, LayerSpecification } from 'maplibre-gl';

import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import { type MapColours, routeLayers } from '../../activity/lib/map-layers';
import type { LngLat } from './geo';

/** Token names for the waypoint markers: a dark disc with a light number in both modes. */
export const WAYPOINT_TOKENS = {
  fill: '--color-on-light',
  text: '--color-on-dark',
} as const;

/** Plain colours for the waypoint markers. */
interface WaypointColours {
  fill: string;
  text: string;
  stroke: string;
}

interface Feature {
  type: 'Feature';
  properties: Record<string, string>;
  geometry: { type: 'Point'; coordinates: LngLat } | { type: 'LineString'; coordinates: LngLat[] };
}

interface FeatureCollection {
  type: 'FeatureCollection';
  features: Feature[];
}

const point = (coordinates: LngLat, properties: Record<string, string>): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Point', coordinates },
});

/** A map click as a waypoint. `wrap()` keeps longitude in -180 to 180 when the map repeats. */
export function waypointFromClick(lngLat: {
  wrap: () => { lat: number; lng: number };
}): RouteWaypoint {
  const { lat, lng } = lngLat.wrap();
  return { lat, lon: lng };
}

/** Positions as MapLibre wants them, longitude first. */
export function toLngLat(points: readonly { lat: number; lon: number }[]): LngLat[] {
  return points.map((p) => [p.lon, p.lat]);
}

/** The route line, or nothing until there are two positions. */
export function lineData(coords: LngLat[]): FeatureCollection {
  if (coords.length < 2) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
    ],
  };
}

/** Start and finish markers, or nothing until there are two positions. */
export function endsData(coords: LngLat[]): FeatureCollection {
  const start = coords[0];
  const finish = coords.at(-1);
  if (coords.length < 2 || start === undefined || finish === undefined) {
    return { type: 'FeatureCollection', features: [] };
  }
  return {
    type: 'FeatureCollection',
    features: [point(start, { end: 'start' }), point(finish, { end: 'finish' })],
  };
}

/** Waypoint markers labelled 1, 2, 3 in order. */
export function waypointData(waypoints: readonly RouteWaypoint[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: waypoints.map((w, i) => point([w.lon, w.lat], { label: String(i + 1) })),
  };
}

/** Source ids; the map updates each with `setData` when the route or waypoints change. */
export const SOURCES = { route: 'route', ends: 'ends', waypoints: 'waypoints' } as const;

/** Sources for the route line, its ends and the waypoints. */
export function mapSources(
  coords: LngLat[],
  waypoints: readonly RouteWaypoint[],
): Record<string, GeoJSONSourceSpecification> {
  return {
    [SOURCES.route]: { type: 'geojson', data: lineData(coords) },
    [SOURCES.ends]: { type: 'geojson', data: endsData(coords) },
    [SOURCES.waypoints]: { type: 'geojson', data: waypointData(waypoints) },
  };
}

/**
 * The activity map's casing, line and end layers (without its cursor), then the waypoint
 * discs. The numbers need the style's glyphs, so they are added only when it has them (the
 * blank offline fallback has none).
 */
export function mapLayers(
  colours: MapColours,
  waypoint: WaypointColours,
  hasGlyphs: boolean,
): LayerSpecification[] {
  const layers = routeLayers(colours).filter((layer) => layer.id !== 'route-cursor');
  layers.push({
    id: 'waypoint-discs',
    type: 'circle',
    source: SOURCES.waypoints,
    paint: {
      'circle-radius': 9,
      'circle-color': waypoint.fill,
      'circle-stroke-width': 2,
      'circle-stroke-color': waypoint.stroke,
    },
  });
  if (hasGlyphs) {
    layers.push({
      id: 'waypoint-labels',
      type: 'symbol',
      source: SOURCES.waypoints,
      layout: {
        'text-field': ['get', 'label'],
        // OpenFreeMap and offline packs both carry this font (CORE_FONT_STACKS in maps/style.rs).
        'text-font': ['Noto Sans Bold'],
        'text-size': 11,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': waypoint.text },
    });
  }
  return layers;
}

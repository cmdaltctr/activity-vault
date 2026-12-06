// Route geometry for the MapLibre map (design D8, spec activity-detail "Route on a map" and
// "Linked cursor"). Pure functions, so they are tested without WebGL.
import type { StyleSpecification } from 'maplibre-gl';

import type { Series } from '../../../ipc/bindings/Series';

/** A position as MapLibre and GeoJSON want it: longitude first. */
export type LngLat = [number, number];

/** The position columns of a series; both are missing when positions were not asked for. */
export type Positions = Pick<Series, 'lat' | 'lon'>;

/** A GeoJSON point feature, as MapLibre GeoJSON sources take it. */
interface PointFeature {
  type: 'Feature';
  properties: Record<string, string>;
  geometry: { type: 'Point'; coordinates: LngLat };
}

/** A GeoJSON feature collection of points. */
interface Points {
  type: 'FeatureCollection';
  features: PointFeature[];
}

/** The position of sample `index`, or `null` when the sample lacks latitude or longitude. */
export function positionAt(positions: Positions, index: number | null): LngLat | null {
  if (index === null) return null;
  const lat = positions.lat?.[index] ?? null;
  const lon = positions.lon?.[index] ?? null;
  return lat === null || lon === null ? null : [lon, lat];
}

/** Every recorded position in sample order. Samples without a position are skipped. */
export function routeCoordinates(positions: Positions): LngLat[] {
  const coords: LngLat[] = [];
  const count = positions.lat?.length ?? 0;
  for (let i = 0; i < count; i += 1) {
    const position = positionAt(positions, i);
    if (position !== null) coords.push(position);
  }
  return coords;
}

/** The south-west and north-east corners of the route, or `null` without positions. */
export function boundsOf(coords: LngLat[]): [LngLat, LngLat] | null {
  const first = coords[0];
  if (first === undefined) return null;
  const south: LngLat = [...first];
  const north: LngLat = [...first];
  for (const [lon, lat] of coords) {
    south[0] = Math.min(south[0], lon);
    south[1] = Math.min(south[1], lat);
    north[0] = Math.max(north[0], lon);
    north[1] = Math.max(north[1], lat);
  }
  return [south, north];
}

function point(coordinates: LngLat, properties: Record<string, string> = {}): PointFeature {
  return { type: 'Feature', properties, geometry: { type: 'Point', coordinates } };
}

/** Start and finish markers, tagged `end: 'start' | 'finish'`. Call with at least one position. */
export function endPoints(coords: LngLat[]): Points {
  const start = coords[0];
  const finish = coords[coords.length - 1];
  if (start === undefined || finish === undefined) return cursorPoint(null);
  return {
    type: 'FeatureCollection',
    features: [point(start, { end: 'start' }), point(finish, { end: 'finish' })],
  };
}

/** The cursor marker: one point, or no point to hide it. */
export function cursorPoint(position: LngLat | null): Points {
  return { type: 'FeatureCollection', features: position === null ? [] : [point(position)] };
}

/**
 * A style with only a background layer. The map switches to it when the OpenFreeMap style
 * fails to load (offline), so the route still draws (design D8).
 */
export function blankStyle(background: string): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': background } }],
  };
}

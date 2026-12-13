// Local route maths for the Routes page (design D8, spec saved-routes "Build a local
// straight-line route with zero network calls"). Pure functions, no network.
import type { RouteBounds } from '../../../ipc/bindings/RouteBounds';
import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import { ROUTE_SPEED_MPS } from '../../transfer/lib/course';

/** Mean Earth radius in metres, the same as `vault-core` routes/math.rs. */
const EARTH_RADIUS_M = 6_371_008.8;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle distance between two positions in metres (haversine). */
export function haversineM(a: RouteWaypoint, b: RouteWaypoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Total length of the straight lines joining `waypoints` in order, in metres. */
export function straightLineDistanceM(waypoints: readonly RouteWaypoint[]): number {
  return waypoints.reduce((total, to, i) => {
    const from = waypoints[i - 1];
    return from === undefined ? total : total + haversineM(from, to);
  }, 0);
}

/** The outdoor route sports `vault-core` accepts (`VALID_ROUTE_SPORTS`). */
export type RouteSport = keyof typeof ROUTE_SPEED_MPS;

export const ROUTE_SPORTS: readonly RouteSport[] = [
  'walking',
  'running',
  'hiking',
  'cycling',
  'generic',
];

/** `key` when it is a route sport, otherwise `generic`. */
export function routeSport(key: string): RouteSport {
  return ROUTE_SPORTS.find((sport) => sport === key) ?? 'generic';
}

/** Moving time in whole seconds at the sport's default speed (design D4). */
export function estimatedTimeS(distanceM: number, sport: string): number {
  return Math.round(distanceM / ROUTE_SPEED_MPS[routeSport(sport)]);
}

/** A position as MapLibre wants it: longitude first. */
export type LngLat = [number, number];

/** South-west and north-east corners of saved route bounds, for `fitBounds`. */
export function boundsCorners(bounds: RouteBounds): [LngLat, LngLat] {
  return [
    [bounds.minLon, bounds.minLat],
    [bounds.maxLon, bounds.maxLat],
  ];
}

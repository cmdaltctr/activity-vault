// The route builder's draft and the save input it turns into (design D8, spec saved-routes
// "Interactive route preview and waypoint builder"). A draft without a snapped plan saves as
// `manual` with straight lines between its waypoints; a snapped draft saves as `routed` with
// the planned points. Pure functions, no network.
import type { PlannedRoute } from '../../../ipc/bindings/PlannedRoute';
import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SaveRouteInput } from '../../../ipc/bindings/SaveRouteInput';
import { validateWatchName } from '../../transfer/lib/name';
import { charCount } from '../../transfer/lib/workout-form';
import { estimatedTimeS, type RouteSport, routeSport } from './geo';

/** FOSSGIS Valhalla takes 2 to 10 waypoints (`MAX_ROUTING_WAYPOINTS` in vault-core). */
const MAX_SNAP_WAYPOINTS = 10;

/** Waypoints a saved route may keep (`MAX_STORED_WAYPOINTS` in vault-core). */
export const MAX_DRAFT_WAYPOINTS = 200;

/** Longest route notes (`MAX_ROUTE_NOTES_CHARS` in vault-core). */
export const MAX_ROUTE_NOTES_CHARS = 512;

export interface RouteDraft {
  /** The route being replaced, or `null` for a new route. */
  id: string | null;
  name: string;
  sport: RouteSport;
  notes: string;
  waypoints: RouteWaypoint[];
  /** The snapped geometry for exactly these waypoints, or `null` for straight lines. */
  planned: PlannedRoute | null;
}

/** An empty draft for a new route. */
export function emptyDraft(): RouteDraft {
  return { id: null, name: '', sport: 'walking', notes: '', waypoints: [], planned: null };
}

/**
 * A draft that edits `route` in place. A routed route keeps its geometry as the plan, so it
 * stays routed unless its waypoints change.
 */
export function draftFromRoute(route: SavedRoute): RouteDraft {
  const planned: PlannedRoute | null =
    route.source === 'routed'
      ? {
          points: route.points,
          distanceM: route.distanceM,
          ascentM: route.ascentM,
          descentM: route.descentM,
          bounds: route.bounds,
          estimatedTimeS: estimatedTimeS(route.distanceM, route.sport),
          elevationAvailable: route.ascentM !== null,
        }
      : null;
  return {
    id: route.id,
    name: route.name,
    sport: routeSport(route.sport),
    notes: route.notes,
    waypoints: route.waypoints.slice(),
    planned,
  };
}

const round6 = (degrees: number): number => Math.round(degrees * 1e6) / 1e6;

/**
 * `waypoints` with `point` added at the end, rounded to 6 decimals. The list is unchanged when
 * it is full or when `point` repeats the last waypoint (the router rejects repeats).
 */
export function addWaypoint(waypoints: RouteWaypoint[], point: RouteWaypoint): RouteWaypoint[] {
  const next = { lat: round6(point.lat), lon: round6(point.lon) };
  const last = waypoints.at(-1);
  if (waypoints.length >= MAX_DRAFT_WAYPOINTS) return waypoints;
  if (last !== undefined && last.lat === next.lat && last.lon === next.lon) return waypoints;
  return [...waypoints, next];
}

/** `waypoints` with the one at `index` swapped with its neighbour `offset` places away. */
export function moveWaypoint(
  waypoints: RouteWaypoint[],
  index: number,
  offset: -1 | 1,
): RouteWaypoint[] {
  const target = index + offset;
  const moving = waypoints[index];
  const other = waypoints[target];
  if (moving === undefined || other === undefined) return waypoints;
  const next = waypoints.slice();
  next[index] = other;
  next[target] = moving;
  return next;
}

/** `waypoints` without the one at `index`. */
export function removeWaypoint(waypoints: RouteWaypoint[], index: number): RouteWaypoint[] {
  return waypoints.filter((_, i) => i !== index);
}

/** Why "Snap to paths" cannot run for these waypoints, or `null` when it can. */
export function snapProblem(waypoints: readonly RouteWaypoint[]): string | null {
  if (waypoints.length < 2) return 'Place at least 2 waypoints to snap to paths.';
  if (waypoints.length > MAX_SNAP_WAYPOINTS) {
    return `Snap to paths takes at most ${String(MAX_SNAP_WAYPOINTS)} waypoints.`;
  }
  return null;
}

/** The notes error, or `null` when the notes fit. */
export function notesProblem(notes: string): string | null {
  return charCount(notes) > MAX_ROUTE_NOTES_CHARS
    ? `Notes must be at most ${String(MAX_ROUTE_NOTES_CHARS)} characters.`
    : null;
}

type DraftCheck = { ok: true; input: SaveRouteInput } | { ok: false; problem: string };

/**
 * The save input for `draft`, or the first problem stopping it. Straight lines save the
 * waypoints themselves as the geometry (`manual`); a snapped draft saves the planned points
 * (`routed`).
 */
export function draftToInput(draft: RouteDraft): DraftCheck {
  const name = validateWatchName(draft.name);
  if (!name.ok) return { ok: false, problem: name.reason };
  const notes = notesProblem(draft.notes);
  if (notes !== null) return { ok: false, problem: notes };
  if (draft.waypoints.length < 2) {
    return { ok: false, problem: 'Place at least 2 waypoints on the map.' };
  }
  const points =
    draft.planned === null
      ? draft.waypoints.map(({ lat, lon }) => ({ lat, lon, altitudeM: null }))
      : draft.planned.points.map(({ lat, lon, altitudeM }) => ({ lat, lon, altitudeM }));
  return {
    ok: true,
    input: {
      id: draft.id,
      name: name.value,
      sport: draft.sport,
      notes: draft.notes,
      source: draft.planned === null ? 'manual' : 'routed',
      waypoints: draft.waypoints,
      points,
    },
  };
}

/**
 * Typed wrappers for the saved route commands of the open profile.
 * Rust: `src-tauri/src/commands/routes.rs`. Every call rejects with an `IpcError`.
 */
import type { HillPreference } from './bindings/HillPreference';
import type { PlannedRoute } from './bindings/PlannedRoute';
import type { RouteWaypoint } from './bindings/RouteWaypoint';
import type { SavedRoute } from './bindings/SavedRoute';
import type { SavedRouteSummary } from './bindings/SavedRouteSummary';
import type { SaveRouteInput } from './bindings/SaveRouteInput';
import type { UpdateRouteMetadataInput } from './bindings/UpdateRouteMetadataInput';
import { invokeTyped } from './invoke';

/** Saved routes of the open profile, without geometry. */
export function listSavedRoutes(): Promise<SavedRouteSummary[]> {
  return invokeTyped('list_saved_routes');
}

/** One saved route with its points. Rejects with `not_found` for an unknown ID. */
export function getSavedRoute(routeId: string): Promise<SavedRoute> {
  return invokeTyped('get_saved_route', { routeId });
}

/** Creates a route (`input.id` empty) or replaces an existing one. */
export function saveSavedRoute(input: SaveRouteInput): Promise<SavedRoute> {
  return invokeTyped('save_saved_route', { input });
}

/** Renames a route or changes its sport or notes. */
export function updateSavedRouteMetadata(input: UpdateRouteMetadataInput): Promise<SavedRoute> {
  return invokeTyped('update_saved_route_metadata', { input });
}

/** Deletes a route and clears its calendar links. Resolves to the number of entries unlinked. */
export function deleteSavedRoute(routeId: string): Promise<number> {
  return invokeTyped('delete_saved_route', { routeId });
}

/** Opens a GPX file dialog in Rust and saves the track. Resolves to `null` when cancelled. */
export function importGpxRoute(): Promise<SavedRoute | null> {
  return invokeTyped('import_gpx_route');
}

/** Saves a recorded activity's GPS track as a route named `name`. */
export function saveActivityAsRoute(activityId: number, name: string): Promise<SavedRoute> {
  return invokeTyped('save_activity_as_route', { activityId, name });
}

/**
 * Snaps 2 to 10 waypoints to OpenStreetMap paths through FOSSGIS Valhalla. Sends a network
 * request; call only after the owner clicks "Snap to paths". The result is not saved.
 */
export function snapRouteToPaths(
  waypoints: RouteWaypoint[],
  sport: string,
  hillPreference: HillPreference,
): Promise<PlannedRoute> {
  return invokeTyped('snap_route_to_paths', { waypoints, sport, hillPreference });
}

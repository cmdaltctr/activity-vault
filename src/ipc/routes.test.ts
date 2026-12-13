import { describe, it } from 'vitest';

import type { RouteWaypoint } from './bindings/RouteWaypoint';
import type { SaveRouteInput } from './bindings/SaveRouteInput';
import type { UpdateRouteMetadataInput } from './bindings/UpdateRouteMetadataInput';
import {
  deleteSavedRoute,
  getSavedRoute,
  importGpxRoute,
  listSavedRoutes,
  saveActivityAsRoute,
  saveSavedRoute,
  snapRouteToPaths,
  updateSavedRouteMetadata,
} from './routes';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const ROUTE_ID = '2f8fad5b-d9cb-469f-a165-70867728950e';

const WAYPOINTS: RouteWaypoint[] = [
  { lat: 51.5, lon: -0.1 },
  { lat: 51.51, lon: -0.11 },
];

const SAVE_INPUT: SaveRouteInput = {
  id: null,
  name: 'Park loop',
  sport: 'walking',
  notes: '',
  source: 'manual',
  waypoints: WAYPOINTS,
  points: [
    { lat: 51.5, lon: -0.1, altitudeM: null },
    { lat: 51.51, lon: -0.11, altitudeM: null },
  ],
};

const METADATA_INPUT: UpdateRouteMetadataInput = {
  id: ROUTE_ID,
  name: 'Park loop (long)',
  sport: 'running',
  notes: 'Muddy after rain',
};

// Tauri reads camelCase keys into snake_case Rust arguments, so `routeId` reaches `route_id`.
const cases: WrapperCase[] = [
  ['listSavedRoutes', () => listSavedRoutes(), 'list_saved_routes', {}],
  ['getSavedRoute', () => getSavedRoute(ROUTE_ID), 'get_saved_route', { routeId: ROUTE_ID }],
  ['saveSavedRoute', () => saveSavedRoute(SAVE_INPUT), 'save_saved_route', { input: SAVE_INPUT }],
  [
    'updateSavedRouteMetadata',
    () => updateSavedRouteMetadata(METADATA_INPUT),
    'update_saved_route_metadata',
    { input: METADATA_INPUT },
  ],
  [
    'deleteSavedRoute',
    () => deleteSavedRoute(ROUTE_ID),
    'delete_saved_route',
    { routeId: ROUTE_ID },
  ],
  ['importGpxRoute', () => importGpxRoute(), 'import_gpx_route', {}],
  [
    'saveActivityAsRoute',
    () => saveActivityAsRoute(42, 'Sunday run'),
    'save_activity_as_route',
    { activityId: 42, name: 'Sunday run' },
  ],
  [
    'snapRouteToPaths',
    () => snapRouteToPaths(WAYPOINTS, 'cycling', 'flat'),
    'snap_route_to_paths',
    { waypoints: WAYPOINTS, sport: 'cycling', hillPreference: 'flat' },
  ],
];

describe('routes IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('maps not_found errors cleanly from getSavedRoute', async () => {
    await expectIpcError(() => getSavedRoute(ROUTE_ID), {
      kind: 'not_found',
      message: 'Route not found.',
    });
  });

  it('maps network errors cleanly from snapRouteToPaths', async () => {
    await expectIpcError(() => snapRouteToPaths(WAYPOINTS, 'walking', 'balanced'), {
      kind: 'network',
      message: 'The routing service did not answer.',
    });
  });
});

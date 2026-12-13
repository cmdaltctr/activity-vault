import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useEffect } from 'react';
import { beforeEach, describe, expect, test } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { type RoutesPageState, useRoutesPage } from './use-routes-page';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Test',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [],
};

const ROUTE: SavedRoute = {
  id: 'r-ridge',
  name: 'Ridge',
  sport: 'hiking',
  notes: '',
  source: 'gpx',
  distanceM: 1400,
  ascentM: null,
  descentM: null,
  bounds: { minLat: 51.5, maxLat: 51.51, minLon: -0.11, maxLon: -0.1 },
  waypoints: [],
  points: [
    { lat: 51.5, lon: -0.1, distanceM: 0, altitudeM: null },
    { lat: 51.51, lon: -0.11, distanceM: 1400, altitudeM: null },
  ],
  updatedAt: 1_765_000_000,
};

let stored: SavedRoute[];
let latest: RoutesPageState | undefined;
let deleteGate: Promise<void>;
let deleteFails: boolean;

function Probe() {
  const page = useRoutesPage(PROFILE, [], 'r-ridge');
  useEffect(() => {
    latest = page;
  });
  return null;
}

function page(): RoutesPageState {
  if (latest === undefined) throw new Error('Probe has not rendered');
  return latest;
}

beforeEach(() => {
  latest = undefined;
  deleteGate = Promise.resolve();
  deleteFails = false;
  stored = [ROUTE];
  mockIPC((cmd, payload) => {
    const args = payload as Record<string, unknown>;
    switch (cmd) {
      case 'list_map_packs':
        return [];
      case 'list_saved_routes':
        return stored.map((r) => ({ ...r, pointCount: r.points.length }));
      case 'get_saved_route':
        return stored.find((r) => r.id === args.routeId) ?? throwValue({ kind: 'not_found' });
      case 'delete_saved_route':
        if (deleteFails) return throwValue({ kind: 'internal', message: 'Disk full.' });
        stored = stored.filter((r) => r.id !== args.routeId);
        return deleteGate.then(() => 0);
      default:
        return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    }
  });
});

describe('useRoutesPage deleting the selected route', () => {
  test('does not report the route as missing while its delete is in flight', async () => {
    const { client } = await render(<Probe />);
    await settle();
    expect(page().activeId).toBe('r-ridge');

    // The delete reaches the store, but its reply is held back, so the refreshed list can
    // arrive before the page clears the selection.
    let finishDelete: () => void = () => undefined;
    deleteGate = new Promise<void>((resolve) => {
      finishDelete = resolve;
    });
    let deletion: Promise<void> = Promise.resolve();
    await act(async () => {
      deletion = page().confirmDelete();
      await Promise.resolve();
    });
    await client.invalidateQueries({ queryKey: ['profile', PROFILE.id, 'routes'] });
    await settle();
    expect(page().list.data).toEqual([]);
    expect(page().isMissing).toBe(false);

    await act(async () => {
      finishDelete();
      await deletion;
    });
    await settle();
    expect(page().activeId).toBeNull();
    expect(page().isMissing).toBe(false);
  });

  test('a delete that fails keeps the route selected', async () => {
    await render(<Probe />);
    await settle();
    deleteFails = true;
    await act(async () => {
      await page().confirmDelete();
    });
    await settle();
    expect(page().activeId).toBe('r-ridge');
    expect(page().isMissing).toBe(false);
    expect(page().message?.status).toBe('error');
  });

  test('still reports an unknown route from a link as missing', async () => {
    stored = [];
    await render(<Probe />);
    await settle();
    expect(page().isMissing).toBe(true);
  });
});

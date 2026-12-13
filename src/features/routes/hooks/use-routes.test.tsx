import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useEffect } from 'react';
import { beforeEach, describe, expect, test } from 'vitest';

import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SaveRouteInput } from '../../../ipc/bindings/SaveRouteInput';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { routeErrorMessage, useRouteActions, useRouteList } from './use-routes';

function summary(id: string, updatedAt: number): SavedRouteSummary {
  return {
    id,
    name: `Route ${id}`,
    sport: 'walking',
    notes: '',
    source: 'manual',
    distanceM: 1000,
    ascentM: null,
    descentM: null,
    pointCount: 2,
    updatedAt,
  };
}

const INPUT: SaveRouteInput = {
  id: null,
  name: 'Park loop',
  sport: 'walking',
  notes: '',
  source: 'manual',
  waypoints: [
    { lat: 51.5, lon: -0.1 },
    { lat: 51.51, lon: -0.11 },
  ],
  points: [
    { lat: 51.5, lon: -0.1, altitudeM: null },
    { lat: 51.51, lon: -0.11, altitudeM: null },
  ],
};

let routes: SavedRouteSummary[];
let sent: [string, unknown][];
let latest:
  | { list: ReturnType<typeof useRouteList>; actions: ReturnType<typeof useRouteActions> }
  | undefined;

function Probe() {
  const list = useRouteList('p1');
  const actions = useRouteActions('p1');
  useEffect(() => {
    latest = { list, actions };
  });
  return null;
}

function current() {
  if (latest === undefined) throw new Error('Probe has not rendered');
  return latest;
}

const calls = (command: string) => sent.filter(([cmd]) => cmd === command);

beforeEach(() => {
  latest = undefined;
  sent = [];
  routes = [summary('old', 100), summary('new', 300), summary('mid', 200)];
  mockIPC((cmd, payload) => {
    sent.push([cmd, payload]);
    if (cmd === 'list_saved_routes') return routes;
    if (cmd === 'save_saved_route') {
      routes = [...routes, summary('saved', 400)];
      return { id: 'saved' };
    }
    if (cmd === 'delete_saved_route') {
      routes = routes.filter((r) => r.id !== 'mid');
      return 2;
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
});

describe('useRouteList', () => {
  test('lists the routes most recently changed first', async () => {
    await render(<Probe />);
    await settle();
    expect(current().list.data?.map((r) => r.id)).toEqual(['new', 'mid', 'old']);
  });
});

describe('useRouteActions', () => {
  test('save sends the input once and refreshes the list', async () => {
    await render(<Probe />);
    await settle();
    await act(async () => {
      await current().actions.save.mutateAsync(INPUT);
    });
    await settle();
    expect(calls('save_saved_route')).toEqual([['save_saved_route', { input: INPUT }]]);
    expect(calls('list_saved_routes').length).toBeGreaterThanOrEqual(2);
    expect(current().list.data?.[0]?.id).toBe('saved');
  });

  test('delete sends the route ID, reports unlinked entries and refreshes the list', async () => {
    await render(<Probe />);
    await settle();
    let unlinked = 0;
    await act(async () => {
      unlinked = await current().actions.remove.mutateAsync('mid');
    });
    await settle();
    expect(unlinked).toBe(2);
    expect(calls('delete_saved_route')).toEqual([['delete_saved_route', { routeId: 'mid' }]]);
    expect(current().list.data?.map((r) => r.id)).toEqual(['new', 'old']);
  });

  test('a failed delete still refreshes the list, so it shows what is really saved', async () => {
    mockIPC((cmd, payload) => {
      sent.push([cmd, payload]);
      if (cmd === 'list_saved_routes') return routes;
      if (cmd === 'delete_saved_route') {
        routes = routes.filter((r) => r.id !== 'mid');
        return throwValue({ kind: 'io', message: 'Calendar unreadable.' });
      }
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });
    await render(<Probe />);
    await settle();
    const listsBefore = calls('list_saved_routes').length;
    await act(async () => {
      await expect(current().actions.remove.mutateAsync('mid')).rejects.toThrow(
        'Calendar unreadable.',
      );
    });
    await settle();
    expect(calls('list_saved_routes').length).toBeGreaterThan(listsBefore);
    expect(current().list.data?.map((r) => r.id)).toEqual(['new', 'old']);
  });

  test('a cancelled GPX import resolves to null and adds nothing', async () => {
    mockIPC((cmd) => {
      if (cmd === 'list_saved_routes') return routes;
      if (cmd === 'import_gpx_route') return null;
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    });
    await render(<Probe />);
    await settle();
    let imported: SavedRoute | null | undefined;
    await act(async () => {
      imported = await current().actions.importGpx.mutateAsync();
    });
    expect(imported).toBeNull();
  });
});

describe('routeErrorMessage', () => {
  test('uses the plain message, or the fallback when there is none', () => {
    expect(routeErrorMessage(new Error('Disk full'), 'Fallback')).toBe('Disk full');
    expect(routeErrorMessage(new Error(''), 'Fallback')).toBe('Fallback');
    expect(routeErrorMessage('odd', 'Fallback')).toBe('Fallback');
  });
});

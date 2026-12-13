import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { PlannedRoute } from '../../../ipc/bindings/PlannedRoute';
import { throwValue } from '../../../ipc/test-helpers';
import { render } from '../../../test/render';
import { emptyDraft } from '../lib/draft';
import { AUTO_SNAP_DELAY_MS } from './use-auto-snap';
import { type RouteBuilder, useRouteBuilder } from './use-route-builder';

function planned(distanceM: number): PlannedRoute {
  return {
    points: [
      { lat: 51.5, lon: -0.1, distanceM: 0, altitudeM: null },
      { lat: 51.51, lon: -0.11, distanceM, altitudeM: null },
    ],
    distanceM,
    ascentM: null,
    descentM: null,
    bounds: { minLat: 51.5, maxLat: 51.51, minLon: -0.11, maxLon: -0.1 },
    estimatedTimeS: 600,
    elevationAvailable: false,
  };
}

interface PendingSnap {
  waypointCount: number;
  resolve: (route: PlannedRoute) => void;
  reject: (reason: unknown) => void;
}
let pending: PendingSnap[];
let latest: RouteBuilder | undefined;

function Probe() {
  const builder = useRouteBuilder(emptyDraft());
  useEffect(() => {
    latest = builder;
  });
  return null;
}

function builder(): RouteBuilder {
  if (latest === undefined) throw new Error('Probe has not rendered');
  return latest;
}

async function run(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

/** Moves the fake clock on, inside `act` so the effects and state updates it causes flush. */
async function wait(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const addPoint = (n: number) =>
  run(() => {
    builder().actions.add({ lat: 51.5 + n / 100, lon: -0.1 - n / 100 });
  });

beforeEach(async () => {
  vi.useFakeTimers();
  pending = [];
  latest = undefined;
  mockIPC((cmd, payload) => {
    if (cmd !== 'snap_route_to_paths') return throwValue({ kind: 'internal', message: cmd });
    const args = payload as { waypoints: unknown[] };
    return new Promise<PlannedRoute>((resolve, reject) => {
      pending.push({ waypointCount: args.waypoints.length, resolve, reject });
    });
  });
  await render(<Probe />);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Follow roads (auto snap)', () => {
  test('is off by default and sends nothing after edits', async () => {
    expect(builder().followRoads).toBe(false);
    await addPoint(1);
    await addPoint(2);
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(0);
    expect(builder().draft.planned).toBeNull();
  });

  test('sends one request after several quick edits, once the pause ends', async () => {
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await addPoint(1);
    await addPoint(2);
    await wait(AUTO_SNAP_DELAY_MS - 100);
    await addPoint(3);
    await wait(AUTO_SNAP_DELAY_MS - 100);
    expect(pending).toHaveLength(0);

    await wait(100);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.waypointCount).toBe(3);
    await run(() => {
      pending[0]?.resolve(planned(1000));
    });
    expect(builder().draft.planned?.distanceM).toBe(1000);
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(1);
  });

  test('turning it on with a valid draft snaps once, with fewer than two waypoints it does not', async () => {
    await addPoint(1);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await wait(AUTO_SNAP_DELAY_MS * 2);
    expect(pending).toHaveLength(0);
    expect(builder().draft.planned).toBeNull();

    await addPoint(2);
    await wait(AUTO_SNAP_DELAY_MS);
    expect(pending).toHaveLength(1);
  });

  test('a sport or hill change snaps again', async () => {
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await wait(AUTO_SNAP_DELAY_MS);
    await run(() => {
      pending[0]?.resolve(planned(1000));
    });
    expect(pending).toHaveLength(1);

    await run(() => {
      builder().actions.setHill('flat');
    });
    await wait(AUTO_SNAP_DELAY_MS);
    expect(pending).toHaveLength(2);
    await run(() => {
      pending[1]?.resolve(planned(1100));
    });

    await run(() => {
      builder().actions.setSport('cycling');
    });
    await wait(AUTO_SNAP_DELAY_MS);
    expect(pending).toHaveLength(3);
  });

  test('ignores a result that arrives after a later edit, then snaps the new draft', async () => {
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await wait(AUTO_SNAP_DELAY_MS);
    expect(pending).toHaveLength(1);
    expect(builder().isSnapping).toBe(true);

    await addPoint(3);
    await run(() => {
      pending[0]?.resolve(planned(1000));
    });
    expect(builder().draft.planned).toBeNull();
    expect(builder().isSnapping).toBe(false);

    await wait(AUTO_SNAP_DELAY_MS);
    expect(pending).toHaveLength(2);
    expect(pending[1]?.waypointCount).toBe(3);
    await run(() => {
      pending[1]?.resolve(planned(2000));
    });
    expect(builder().draft.planned?.distanceM).toBe(2000);
  });

  test('turning it off cancels a pending wait and sends nothing', async () => {
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await wait(AUTO_SNAP_DELAY_MS - 100);
    await run(() => {
      builder().actions.setFollowRoads(false);
    });
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(0);
    expect(builder().draft.waypoints).toHaveLength(2);
    expect(builder().draft.planned).toBeNull();
  });

  test('turning it off keeps the snapped line as it is', async () => {
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await wait(AUTO_SNAP_DELAY_MS);
    await run(() => {
      pending[0]?.resolve(planned(1000));
    });
    await run(() => {
      builder().actions.setFollowRoads(false);
    });
    expect(builder().draft.planned?.distanceM).toBe(1000);
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(1);
  });

  test('keeps the waypoints, shows the plain message and does not retry when a snap fails', async () => {
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await wait(AUTO_SNAP_DELAY_MS);
    await run(() => {
      pending[0]?.reject({ kind: 'network', message: 'The routing service did not answer.' });
    });
    expect(builder().snapError).toBe('The routing service did not answer.');
    expect(builder().draft.waypoints).toHaveLength(2);
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(1);
  });

  test('loading another draft switches it off and cancels a pending wait', async () => {
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    await run(() => {
      builder().actions.load(emptyDraft());
    });
    expect(builder().followRoads).toBe(false);
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(0);
  });

  test('leaving the builder cancels a pending wait', async () => {
    const view = await render(<Probe />);
    await addPoint(1);
    await addPoint(2);
    await run(() => {
      builder().actions.setFollowRoads(true);
    });
    view.unmount();
    await wait(AUTO_SNAP_DELAY_MS * 3);
    expect(pending).toHaveLength(0);
  });
});

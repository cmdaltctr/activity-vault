import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useEffect } from 'react';
import { beforeEach, describe, expect, test } from 'vitest';

import type { PlannedRoute } from '../../../ipc/bindings/PlannedRoute';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { emptyDraft } from '../lib/draft';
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

/** A snap request the test settles by hand, so it can change the builder while one is in flight. */
interface PendingSnap {
  hillPreference: string;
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

async function run(action: () => void | Promise<void>): Promise<void> {
  await act(async () => {
    await action();
  });
}

async function placeTwoWaypoints(): Promise<void> {
  await run(() => {
    builder().actions.add({ lat: 51.5, lon: -0.1 });
  });
  await run(() => {
    builder().actions.add({ lat: 51.51, lon: -0.11 });
  });
}

/** Starts a snap and leaves it in flight. */
async function startSnap(): Promise<PendingSnap> {
  const before = pending.length;
  await run(() => {
    void builder().actions.snap();
  });
  const started = pending[before];
  if (started === undefined) throw new Error('The snap request was not sent');
  return started;
}

beforeEach(async () => {
  pending = [];
  latest = undefined;
  mockIPC((cmd, payload) => {
    if (cmd !== 'snap_route_to_paths') return throwValue({ kind: 'internal', message: cmd });
    const args = payload as { hillPreference: string };
    return new Promise<PlannedRoute>((resolve, reject) => {
      pending.push({ hillPreference: args.hillPreference, resolve, reject });
    });
  });
  await render(<Probe />);
  await placeTwoWaypoints();
});

describe('useRouteBuilder snapping', () => {
  test('keeps a snapped route when the hill preference is set to the same value', async () => {
    const request = await startSnap();
    await run(() => {
      request.resolve(planned(1000));
    });
    await settle();
    expect(builder().draft.planned?.distanceM).toBe(1000);

    await run(() => {
      builder().actions.setHill('balanced');
    });
    expect(builder().draft.planned?.distanceM).toBe(1000);
  });

  test('drops a snapped route when the hill preference changes', async () => {
    const request = await startSnap();
    await run(() => {
      request.resolve(planned(1000));
    });
    await settle();
    await run(() => {
      builder().actions.setHill('flat');
    });
    expect(builder().hill).toBe('flat');
    expect(builder().draft.planned).toBeNull();
  });

  test('ignores a plan that arrives after the hill preference changed', async () => {
    const request = await startSnap();
    expect(request.hillPreference).toBe('balanced');
    await run(() => {
      builder().actions.setHill('hilly');
    });
    await run(() => {
      request.resolve(planned(1000));
    });
    await settle();
    expect(builder().draft.planned).toBeNull();
    expect(builder().isSnapping).toBe(false);
  });

  test('ignores a plan that arrives after a waypoint was added', async () => {
    const request = await startSnap();
    await run(() => {
      builder().actions.add({ lat: 51.52, lon: -0.12 });
    });
    await run(() => {
      request.resolve(planned(1000));
    });
    await settle();
    expect(builder().draft.planned).toBeNull();
    expect(builder().draft.waypoints).toHaveLength(3);
  });

  test('shows no error when an abandoned snap fails after the draft was edited', async () => {
    const request = await startSnap();
    await run(() => {
      builder().actions.add({ lat: 51.52, lon: -0.12 });
    });
    await run(() => {
      request.reject({ kind: 'network', message: 'The routing service did not answer.' });
    });
    await settle();
    expect(builder().snapError).toBeNull();
    expect(builder().isSnapping).toBe(false);
  });

  test('shows no error when a snap fails after another draft was loaded', async () => {
    const request = await startSnap();
    await run(() => {
      builder().actions.load(emptyDraft());
    });
    await run(() => {
      request.reject({ kind: 'network', message: 'The routing service did not answer.' });
    });
    await settle();
    expect(builder().snapError).toBeNull();
  });

  test('shows the error of the current snap that fails', async () => {
    const request = await startSnap();
    await run(() => {
      request.reject({ kind: 'network', message: 'The routing service did not answer.' });
    });
    await settle();
    expect(builder().snapError).toBe('The routing service did not answer.');
    expect(builder().isSnapping).toBe(false);
  });

  test('a new snap started after an edit is not cut short by the old one finishing', async () => {
    const old = await startSnap();
    await run(() => {
      builder().actions.add({ lat: 51.52, lon: -0.12 });
    });
    const current = await startSnap();
    await run(() => {
      old.resolve(planned(1000));
    });
    await settle();
    expect(builder().isSnapping).toBe(true);
    expect(builder().draft.planned).toBeNull();
    await run(() => {
      current.resolve(planned(2000));
    });
    await settle();
    expect(builder().isSnapping).toBe(false);
    expect(builder().draft.planned?.distanceM).toBe(2000);
  });
});

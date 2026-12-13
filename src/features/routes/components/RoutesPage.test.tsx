import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { PlannedRoute } from '../../../ipc/bindings/PlannedRoute';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SaveRouteInput } from '../../../ipc/bindings/SaveRouteInput';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { RoutesPage } from './RoutesPage';

// jsdom has no WebGL. The stand-in map places synthetic waypoints when the page lets the
// map add them, the way a click on the real map does.
let nextClick = 0;
vi.mock('./RoutePreviewMap', async () => {
  const { Button } = await import('@astryxdesign/core/Button');
  return {
    RoutePreviewMap: ({ onMapClick }: { onMapClick?: (point: RouteWaypoint) => void }) =>
      onMapClick === undefined ? null : (
        <Button
          label="Place test waypoint"
          onClick={() => {
            nextClick += 1;
            onMapClick({ lat: 51.5 + nextClick / 100, lon: -0.1 - nextClick / 100 });
          }}
        />
      ),
  };
});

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
  watches: [{ unitId: 42, model: 'Test watch', autoBackup: false }],
};

const PLANNED: PlannedRoute = {
  points: [
    { lat: 51.51, lon: -0.11, distanceM: 0, altitudeM: 10 },
    { lat: 51.515, lon: -0.115, distanceM: 700, altitudeM: null },
    { lat: 51.52, lon: -0.12, distanceM: 1400, altitudeM: 14 },
  ],
  distanceM: 1400,
  ascentM: 4,
  descentM: 0,
  bounds: { minLat: 51.51, maxLat: 51.52, minLon: -0.12, maxLon: -0.11 },
  estimatedTimeS: 1037,
  elevationAvailable: true,
};

function savedFrom(input: SaveRouteInput, id: string): SavedRoute {
  return {
    id,
    name: input.name,
    sport: input.sport,
    notes: input.notes,
    source: input.source,
    distanceM: 1400,
    ascentM: null,
    descentM: null,
    bounds: PLANNED.bounds,
    waypoints: input.waypoints,
    points: input.points.map((p, i) => ({ ...p, distanceM: i * 700 })),
    updatedAt: 1_765_000_000,
  };
}

function summaryOf(route: SavedRoute): SavedRouteSummary {
  return {
    id: route.id,
    name: route.name,
    sport: route.sport,
    notes: route.notes,
    source: route.source,
    distanceM: route.distanceM,
    ascentM: route.ascentM,
    descentM: route.descentM,
    pointCount: route.points.length,
    updatedAt: route.updatedAt,
  };
}

let sent: [string, unknown][];
let stored: SavedRoute[];
let snapReplies: (() => PlannedRoute)[];

const calls = (command: string) => sent.filter(([cmd]) => cmd === command);

function useBackend() {
  mockIPC((cmd, payload) => {
    sent.push([cmd, payload]);
    const args = payload as Record<string, unknown>;
    switch (cmd) {
      case 'list_map_packs':
        return [];
      case 'list_saved_routes':
        return stored.map(summaryOf);
      case 'get_saved_route': {
        const found = stored.find((r) => r.id === args.routeId);
        return found ?? throwValue({ kind: 'not_found', message: 'Route not found.' });
      }
      case 'save_saved_route': {
        const route = savedFrom(args.input as SaveRouteInput, 'r-new');
        stored = [...stored, route];
        return route;
      }
      case 'snap_route_to_paths': {
        const reply = snapReplies.shift();
        return reply === undefined
          ? throwValue({ kind: 'internal', message: 'no reply' })
          : reply();
      }
      case 'delete_saved_route':
        stored = stored.filter((r) => r.id !== args.routeId);
        return 1;
      default:
        return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    }
  });
}

function buttons(label: string): HTMLButtonElement[] {
  return [...document.body.querySelectorAll('button')].filter(
    (b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label,
  );
}

function button(label: string): HTMLButtonElement {
  const found = buttons(label)[0];
  if (found === undefined) throw new Error(`No button "${label}"`);
  return found;
}

async function click(label: string): Promise<void> {
  const target = button(label);
  act(() => {
    target.click();
  });
  await settle();
}

async function typeInto(labelText: string, value: string): Promise<void> {
  const label = [...document.body.querySelectorAll('label')].find((l) =>
    l.textContent.startsWith(labelText),
  );
  const input = label?.control;
  if (!(input instanceof HTMLInputElement)) throw new Error(`No input "${labelText}"`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

const isDisabled = (b: HTMLButtonElement) =>
  b.disabled || b.getAttribute('aria-disabled') === 'true';

beforeEach(() => {
  sent = [];
  stored = [];
  snapReplies = [];
  nextClick = 0;
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  useBackend();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('building a route', () => {
  test('straight lines save as manual and never call the router', async () => {
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    await click('Place test waypoint');
    await click('Place test waypoint');
    await click('Place test waypoint');
    expect(container.textContent).toContain('3 waypoints');
    await typeInto('Route name', 'Park loop');
    await click('Save route');

    const saves = calls('save_saved_route');
    expect(saves).toHaveLength(1);
    const input = (saves[0]?.[1] as { input: SaveRouteInput }).input;
    expect(input).toMatchObject({
      id: null,
      name: 'Park loop',
      sport: 'walking',
      source: 'manual',
    });
    expect(input.waypoints).toEqual([
      { lat: 51.51, lon: -0.11 },
      { lat: 51.52, lon: -0.12 },
      { lat: 51.53, lon: -0.13 },
    ]);
    expect(input.points).toEqual(input.waypoints.map((w) => ({ ...w, altitudeM: null })));
    expect(calls('snap_route_to_paths')).toEqual([]);
    expect(calls('search_map_places')).toEqual([]);
    // The saved route opens in the preview.
    const headings = [...container.querySelectorAll('h2')].map((h) => h.textContent);
    expect(headings).toContain('Park loop');
  });

  test('"Snap to paths" calls the router only on click and keeps waypoints when it fails', async () => {
    snapReplies = [
      () => throwValue({ kind: 'network', message: 'The routing service did not answer.' }),
      () => PLANNED,
    ];
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    expect(isDisabled(button('Snap to paths'))).toBe(true);
    await click('Place test waypoint');
    await click('Place test waypoint');
    expect(calls('snap_route_to_paths')).toEqual([]);

    await click('Snap to paths');
    expect(calls('snap_route_to_paths')).toEqual([
      [
        'snap_route_to_paths',
        {
          waypoints: [
            { lat: 51.51, lon: -0.11 },
            { lat: 51.52, lon: -0.12 },
          ],
          sport: 'walking',
          hillPreference: 'balanced',
        },
      ],
    ]);
    expect(container.textContent).toContain('The routing service did not answer.');
    expect(container.textContent).toContain('2 waypoints');
    expect(container.textContent).not.toContain('Snapped to paths');

    await click('Snap to paths');
    expect(calls('snap_route_to_paths')).toHaveLength(2);
    expect(container.textContent).toContain('Snapped to paths');
    expect(container.textContent).not.toContain('The routing service did not answer.');

    await typeInto('Route name', 'Canal path');
    await click('Save route');
    const input = (calls('save_saved_route')[0]?.[1] as { input: SaveRouteInput }).input;
    expect(input.source).toBe('routed');
    expect(input.waypoints).toHaveLength(2);
    expect(input.points).toEqual([
      { lat: 51.51, lon: -0.11, altitudeM: 10 },
      { lat: 51.515, lon: -0.115, altitudeM: null },
      { lat: 51.52, lon: -0.12, altitudeM: 14 },
    ]);
  });

  test('a new waypoint after snapping falls back to straight lines', async () => {
    snapReplies = [() => PLANNED];
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    await click('Place test waypoint');
    await click('Place test waypoint');
    await click('Snap to paths');
    expect(container.textContent).toContain('Snapped to paths');
    await click('Place test waypoint');
    expect(container.textContent).not.toContain('Snapped to paths');
    await typeInto('Route name', 'Three points');
    await click('Save route');
    const input = (calls('save_saved_route')[0]?.[1] as { input: SaveRouteInput }).input;
    expect(input.source).toBe('manual');
    expect(input.points).toHaveLength(3);
  });

  test('"Follow roads" is off by default and swaps the Snap button for automatic snapping', async () => {
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    const toggle = [...document.body.querySelectorAll('label')].find((l) =>
      l.textContent.startsWith('Follow roads'),
    )?.control;
    if (!(toggle instanceof HTMLInputElement)) throw new Error('No Follow roads switch');
    expect(toggle.checked).toBe(false);
    expect(container.textContent).toContain('FOSSGIS Valhalla');
    expect(buttons('Snap to paths')).toHaveLength(1);

    act(() => {
      toggle.click();
    });
    await settle();
    expect(toggle.checked).toBe(true);
    expect(buttons('Snap to paths')).toHaveLength(0);
    expect(calls('snap_route_to_paths')).toEqual([]);

    act(() => {
      toggle.click();
    });
    await settle();
    expect(toggle.checked).toBe(false);
    expect(buttons('Snap to paths')).toHaveLength(1);
  });

  test('moves and removes waypoints with the buttons', async () => {
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    await click('Place test waypoint');
    await click('Place test waypoint');
    await click('Place test waypoint');
    await click('Move waypoint 1 down');
    await click('Remove waypoint 3');
    expect(container.textContent).toContain('2 waypoints');
    await typeInto('Route name', 'Reordered');
    await click('Save route');
    const input = (calls('save_saved_route')[0]?.[1] as { input: SaveRouteInput }).input;
    expect(input.waypoints).toEqual([
      { lat: 51.52, lon: -0.12 },
      { lat: 51.51, lon: -0.11 },
    ]);
  });
});

describe('viewing saved routes', () => {
  const ROUTE: SavedRoute = savedFrom(
    {
      id: null,
      name: 'Ridge',
      sport: 'hiking',
      notes: 'Windy at the top',
      source: 'gpx',
      waypoints: [],
      points: PLANNED.points.map(({ lat, lon, altitudeM }) => ({ lat, lon, altitudeM })),
    },
    'r-ridge',
  );

  test('an unknown route ID from a link selects nothing and says so', async () => {
    stored = [ROUTE];
    const { container } = await render(
      <RoutesPage profile={PROFILE} mountedWatches={[]} initialRouteId="r-gone" />,
    );
    await settle();
    expect(container.textContent).toContain('That route is no longer saved');
    expect(calls('get_saved_route')).toEqual([]);
  });

  test('"Send to watch" waits for one of the profile watches to be plugged in', async () => {
    stored = [ROUTE];
    const unplugged = await render(
      <RoutesPage profile={PROFILE} mountedWatches={[]} initialRouteId="r-ridge" />,
    );
    await settle();
    expect(unplugged.container.textContent).toContain('Windy at the top');
    expect(isDisabled(button('Send to watch'))).toBe(true);
    expect(unplugged.container.textContent).toContain('Plug in your watch');
    unplugged.unmount();

    await render(
      <RoutesPage
        profile={PROFILE}
        mountedWatches={[
          {
            unitId: 42,
            model: 'Test watch',
            ownerId: PROFILE.id,
            newFiles: 0,
            newMonitoringFiles: 0,
          },
        ]}
        initialRouteId="r-ridge"
      />,
    );
    await settle();
    expect(isDisabled(button('Send to watch'))).toBe(false);
  });

  test('deletes only after confirming in the dialog', async () => {
    stored = [ROUTE];
    const { container } = await render(
      <RoutesPage profile={PROFILE} mountedWatches={[]} initialRouteId="r-ridge" />,
    );
    await settle();
    await click('Delete');
    expect(calls('delete_saved_route')).toEqual([]);
    await click('Delete route');
    expect(calls('delete_saved_route')).toEqual([['delete_saved_route', { routeId: 'r-ridge' }]]);
    expect(container.textContent).toContain('Deleted "Ridge"');
    expect(container.textContent).toContain('1 calendar entry keeps its date');
  });
});

describe('split view', () => {
  const handle = (container: HTMLElement) =>
    container.querySelector('[role="separator"][aria-label="Resize route panel"]');

  function stubWideWindow(isWide: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      media: query,
      matches: isWide,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  }

  test('a wide window shows a keyboard-reachable handle to resize the panel', async () => {
    stubWideWindow(true);
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    const separator = handle(container);
    expect(separator).not.toBeNull();
    expect(separator?.getAttribute('tabindex')).toBe('0');
  });

  test('a narrow window stacks the panes with no handle', async () => {
    stubWideWindow(false);
    const { container } = await render(<RoutesPage profile={PROFILE} mountedWatches={[]} />);
    await settle();
    await click('New route');
    expect(handle(container)).toBeNull();
  });
});

describe('a new route for a workout (ADR-025)', () => {
  const HANDOFF = {
    templateId: 'tpl-run',
    draft: { name: 'Tempo Run', sport: 'running' as const, notes: '', blocks: [] },
  };

  test('opens the builder with the workout sport and returns the saved route', async () => {
    const onDone = vi.fn();
    const { container } = await render(
      <RoutesPage
        profile={PROFILE}
        mountedWatches={[]}
        forWorkout={HANDOFF}
        onWorkoutRouteDone={onDone}
      />,
    );
    await settle();

    expect(container.textContent).toContain('New route for "Tempo Run"');
    await click('Place test waypoint');
    await click('Place test waypoint');
    await typeInto('Route name', 'Tempo loop');
    await click('Save route');

    const input = (calls('save_saved_route')[0]?.[1] as { input: SaveRouteInput }).input;
    expect(input).toMatchObject({ name: 'Tempo loop', sport: 'running' });
    expect(onDone).toHaveBeenCalledWith('r-new');
  });

  test('"Back to workout" returns without a route', async () => {
    const onDone = vi.fn();
    await render(
      <RoutesPage
        profile={PROFILE}
        mountedWatches={[]}
        forWorkout={HANDOFF}
        onWorkoutRouteDone={onDone}
      />,
    );
    await settle();

    await click('Back to workout');
    expect(onDone).toHaveBeenCalledWith(null);
    expect(calls('save_saved_route')).toEqual([]);
  });
});

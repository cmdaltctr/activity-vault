import { describe, expect, test } from 'vitest';

import type { PlannedRoute } from '../../../ipc/bindings/PlannedRoute';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import {
  addWaypoint,
  draftFromRoute,
  draftToInput,
  emptyDraft,
  MAX_DRAFT_WAYPOINTS,
  moveWaypoint,
  notesProblem,
  removeWaypoint,
  type RouteDraft,
  snapProblem,
} from './draft';

const A = { lat: 51.5, lon: -0.1 };
const B = { lat: 51.51, lon: -0.11 };
const C = { lat: 51.52, lon: -0.12 };

const PLANNED: PlannedRoute = {
  points: [
    { lat: 51.5, lon: -0.1, distanceM: 0, altitudeM: 12 },
    { lat: 51.505, lon: -0.105, distanceM: 700, altitudeM: null },
    { lat: 51.51, lon: -0.11, distanceM: 1400, altitudeM: 20 },
  ],
  distanceM: 1400,
  ascentM: 8,
  descentM: 0,
  bounds: { minLat: 51.5, maxLat: 51.51, minLon: -0.11, maxLon: -0.1 },
  estimatedTimeS: 1037,
  elevationAvailable: true,
};

function draft(overrides: Partial<RouteDraft> = {}): RouteDraft {
  return { ...emptyDraft(), name: 'Park loop', waypoints: [A, B, C], ...overrides };
}

test('a new draft is empty, on foot and not snapped', () => {
  expect(emptyDraft()).toEqual({
    id: null,
    name: '',
    sport: 'walking',
    notes: '',
    waypoints: [],
    planned: null,
  });
});

describe('waypoint editing', () => {
  test('adds at the end, rounded to 6 decimals', () => {
    expect(addWaypoint([A], { lat: 1.23456789, lon: -2.00000049 })).toEqual([
      A,
      { lat: 1.234568, lon: -2 },
    ]);
  });

  test('ignores a repeat of the last waypoint but not of an earlier one', () => {
    const list = [A, B];
    expect(addWaypoint(list, { ...B })).toBe(list);
    expect(addWaypoint(list, { ...A })).toEqual([A, B, A]);
  });

  test('a point sharing only the latitude or only the longitude is new', () => {
    expect(addWaypoint([B], { lat: B.lat, lon: 0.5 })).toEqual([B, { lat: B.lat, lon: 0.5 }]);
    expect(addWaypoint([B], { lat: 0.5, lon: B.lon })).toEqual([B, { lat: 0.5, lon: B.lon }]);
  });

  test('stops at the stored waypoint limit', () => {
    const full = Array.from({ length: MAX_DRAFT_WAYPOINTS }, (_, i) => ({ lat: i / 1000, lon: 0 }));
    expect(addWaypoint(full, { lat: 89, lon: 1 })).toBe(full);
    expect(addWaypoint(full.slice(1), { lat: 89, lon: 1 })).toHaveLength(MAX_DRAFT_WAYPOINTS);
  });

  test('moves a waypoint up or down by swapping neighbours', () => {
    expect(moveWaypoint([A, B, C], 1, -1)).toEqual([B, A, C]);
    expect(moveWaypoint([A, B, C], 1, 1)).toEqual([A, C, B]);
  });

  test('compares a new point with the last waypoint, not the second', () => {
    const list = [A, B, C];
    expect(addWaypoint(list, { ...C })).toBe(list);
    expect(addWaypoint(list, { ...B })).toEqual([A, B, C, B]);
  });

  test('a move returns a new list and leaves the old one alone', () => {
    const list = [A, B, C];
    const moved = moveWaypoint(list, 0, 1);
    expect(moved).toEqual([B, A, C]);
    expect(list).toEqual([A, B, C]);
  });

  test('leaves the list unchanged when a move would leave it', () => {
    const list = [A, B, C];
    expect(moveWaypoint(list, -1, 1)).toBe(list);
    expect(moveWaypoint(list, 0, -1)).toBe(list);
    expect(moveWaypoint(list, 2, 1)).toBe(list);
  });

  test('removes one waypoint by index', () => {
    expect(removeWaypoint([A, B, C], 1)).toEqual([A, C]);
    expect(removeWaypoint([A, B, C], 5)).toEqual([A, B, C]);
  });
});

describe('snapProblem', () => {
  test('needs 2 to 10 waypoints', () => {
    expect(snapProblem([A])).toBe('Place at least 2 waypoints to snap to paths.');
    expect(snapProblem([A, B])).toBeNull();
    const ten = Array.from({ length: 10 }, (_, i) => ({ lat: i, lon: 0 }));
    expect(snapProblem(ten)).toBeNull();
    expect(snapProblem([...ten, C])).toBe('Snap to paths takes at most 10 waypoints.');
  });
});

describe('notesProblem', () => {
  test('allows up to 512 characters, counting code points', () => {
    expect(notesProblem('a'.repeat(512))).toBeNull();
    expect(notesProblem('a'.repeat(513))).toBe('Notes must be at most 512 characters.');
    expect(notesProblem('🏃'.repeat(512))).toBeNull();
  });
});

describe('draftToInput', () => {
  test('a straight-line draft saves as manual with its waypoints as the points', () => {
    const check = draftToInput(draft({ name: '  Park loop  ', notes: 'Easy' }));
    expect(check).toEqual({
      ok: true,
      input: {
        id: null,
        name: 'Park loop',
        sport: 'walking',
        notes: 'Easy',
        source: 'manual',
        waypoints: [A, B, C],
        points: [
          { ...A, altitudeM: null },
          { ...B, altitudeM: null },
          { ...C, altitudeM: null },
        ],
      },
    });
  });

  test('a snapped draft saves as routed with the planned points and altitudes', () => {
    const check = draftToInput(draft({ id: 'r1', sport: 'cycling', planned: PLANNED }));
    if (!check.ok) throw new Error(check.problem);
    expect(check.input.source).toBe('routed');
    expect(check.input.id).toBe('r1');
    expect(check.input.sport).toBe('cycling');
    expect(check.input.waypoints).toEqual([A, B, C]);
    expect(check.input.points).toEqual([
      { lat: 51.5, lon: -0.1, altitudeM: 12 },
      { lat: 51.505, lon: -0.105, altitudeM: null },
      { lat: 51.51, lon: -0.11, altitudeM: 20 },
    ]);
  });

  test('refuses a bad name, long notes or fewer than two waypoints', () => {
    expect(draftToInput(draft({ name: '' }))).toEqual({
      ok: false,
      problem: 'Enter a name of at least 1 character.',
    });
    expect(draftToInput(draft({ name: 'Sixteen chars 16' }))).toMatchObject({ ok: false });
    expect(draftToInput(draft({ name: 'Café' }))).toMatchObject({ ok: false });
    expect(draftToInput(draft({ notes: 'x'.repeat(513) }))).toEqual({
      ok: false,
      problem: 'Notes must be at most 512 characters.',
    });
    expect(draftToInput(draft({ waypoints: [A] }))).toEqual({
      ok: false,
      problem: 'Place at least 2 waypoints on the map.',
    });
  });
});

describe('draftFromRoute', () => {
  const saved: SavedRoute = {
    id: 'r1',
    name: 'Ridge',
    sport: 'hiking',
    notes: 'Windy',
    source: 'routed',
    distanceM: 1400,
    ascentM: 8,
    descentM: 0,
    bounds: PLANNED.bounds,
    waypoints: [A, B],
    points: PLANNED.points,
    updatedAt: 1_765_000_000,
  };

  test('a routed route keeps its geometry as the plan', () => {
    const result = draftFromRoute(saved);
    expect(result).toMatchObject({ id: 'r1', name: 'Ridge', sport: 'hiking', notes: 'Windy' });
    expect(result.waypoints).toEqual([A, B]);
    expect(result.waypoints).not.toBe(saved.waypoints);
    expect(result.planned).toEqual({
      points: PLANNED.points,
      distanceM: 1400,
      ascentM: 8,
      descentM: 0,
      bounds: PLANNED.bounds,
      estimatedTimeS: 1273,
      elevationAvailable: true,
    });
  });

  test('a manual route has no plan, and an unknown sport becomes generic', () => {
    const result = draftFromRoute({ ...saved, source: 'manual', sport: 'rowing', ascentM: null });
    expect(result.planned).toBeNull();
    expect(result.sport).toBe('generic');
  });

  test('a routed route without elevation says so', () => {
    expect(draftFromRoute({ ...saved, ascentM: null }).planned?.elevationAvailable).toBe(false);
  });
});

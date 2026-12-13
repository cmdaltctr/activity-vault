import { describe, expect, test } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import type { MultisportKind } from '../../../ipc/bindings/MultisportKind';
import { groupRows, type LegGroup, type ListEntry } from './group-rows';

// Synthetic values only. A single-session activity.
function single(id: number, startTimeUtc: number): ActivityRow {
  return {
    id,
    startTimeUtc,
    utcOffsetS: 0,
    sport: 'running',
    subSport: null,
    distance: 5000,
    movingTime: 1500,
    elapsedTime: 1600,
    avgHeartRate: 140,
    ascent: 20,
    multisport: null,
  };
}

const RACE_START = 1_700_000_000;

/** One leg of a five-leg triathlon whose leg 0 has id `firstLegId`. */
function leg(
  firstLegId: number,
  sessionIndex: number,
  overrides: Partial<ActivityRow> = {},
  kind: MultisportKind = 'triathlon',
): ActivityRow {
  return {
    id: firstLegId + sessionIndex,
    startTimeUtc: RACE_START + sessionIndex * 600,
    utcOffsetS: 3600 + sessionIndex,
    sport: ['open_water', 'transition', 'cycling', 'transition', 'running'][sessionIndex] ?? 'x',
    subSport: null,
    distance: null,
    movingTime: null,
    elapsedTime: null,
    avgHeartRate: null,
    ascent: null,
    multisport: { kind, firstLegId, legCount: 5, sessionIndex },
    ...overrides,
  };
}

/** A whole triathlon, newest leg first as vault-core returns the list. */
function triathlon(firstLegId: number): ActivityRow[] {
  return [
    leg(firstLegId, 4, { distance: 10_000, movingTime: 2700, elapsedTime: 2800 }),
    leg(firstLegId, 3, { distance: 0, movingTime: 60, elapsedTime: 70 }),
    leg(firstLegId, 2, { distance: 40_000, movingTime: 4000, elapsedTime: 4100, ascent: 300 }),
    leg(firstLegId, 1, { movingTime: 120, elapsedTime: 130 }),
    leg(firstLegId, 0, { distance: 1500, movingTime: 1600, elapsedTime: 1650, ascent: 2 }),
  ];
}

function onlyGroup(entries: ListEntry[]): LegGroup {
  const groups = entries.flatMap((entry) => (entry.type === 'group' ? [entry.group] : []));
  expect(groups).toHaveLength(1);
  const [group] = groups;
  if (group === undefined) throw new Error('no group');
  return group;
}

/** A short label per entry, to check the order. */
function shape(entries: ListEntry[]): string[] {
  return entries.map((entry) =>
    entry.type === 'group' ? `g${String(entry.group.firstLegId)}` : String(entry.row.id),
  );
}

describe('groupRows (add-multisport-activities D9, task 7.7)', () => {
  test('single-session rows are untouched, in their order, with no kind', () => {
    const rows = [single(2, 200), single(1, 100)];
    expect(groupRows(rows)).toEqual([
      { type: 'activity', row: rows[0], kind: null },
      { type: 'activity', row: rows[1], kind: null },
    ]);
  });

  test('the legs of one file make one group between the activities around it', () => {
    const newer = single(99, RACE_START + 9000);
    const older = single(1, RACE_START - 9000);
    const entries = groupRows([newer, ...triathlon(10), older]);
    expect(shape(entries)).toEqual(['99', 'g10', '1']);
  });

  test('the group holds its legs in leg order, with kind, first leg and id', () => {
    const group = onlyGroup(groupRows(triathlon(10)));
    expect(group.legs.map((row) => row.id)).toEqual([10, 11, 12, 13, 14]);
    expect(group.kind).toBe('triathlon');
    expect(group.firstLegId).toBe(10);
    expect(group.id).toBe(10);
  });

  test('the group sits where its first present leg is, not where a later leg is', () => {
    const other = single(50, RACE_START);
    const [leg0, leg2] = [leg(10, 0), leg(10, 2)];
    expect(shape(groupRows([leg2, other, leg0]))).toEqual(['50', 'g10']);
    expect(shape(groupRows([leg0, other, leg2]))).toEqual(['g10', '50']);
  });

  test('distance, moving time, elapsed time and ascent are summed, transitions included', () => {
    const group = onlyGroup(groupRows(triathlon(10)));
    expect(group.distance).toBe(51_500);
    expect(group.movingTime).toBe(1600 + 120 + 4000 + 60 + 2700);
    expect(group.elapsedTime).toBe(1650 + 130 + 4100 + 70 + 2800);
    expect(group.ascent).toBe(302);
  });

  test('a value no leg has stays missing, so the list shows a dash', () => {
    const group = onlyGroup(groupRows([leg(10, 1), leg(10, 3)]));
    expect(group.distance).toBeNull();
    expect(group.movingTime).toBeNull();
    expect(group.elapsedTime).toBeNull();
    expect(group.ascent).toBeNull();
    expect(group.avgHeartRate).toBeNull();
  });

  test('the start is the first present leg’s start and offset', () => {
    const group = onlyGroup(groupRows([leg(10, 4), leg(10, 2), leg(10, 1)]));
    expect(group.startTimeUtc).toBe(RACE_START + 600);
    expect(group.utcOffsetS).toBe(3601);
    expect(group.id).toBe(11);
  });

  test('heart rate is weighted by elapsed time over the legs that have one', () => {
    const group = onlyGroup(
      groupRows([
        leg(10, 0, { avgHeartRate: 150, elapsedTime: 1000 }),
        leg(10, 1, { avgHeartRate: null, elapsedTime: 500 }),
        leg(10, 2, { avgHeartRate: 120, elapsedTime: 3000 }),
        // No elapsed time: it cannot be weighted, so it is left out.
        leg(10, 3, { avgHeartRate: 200, elapsedTime: null }),
      ]),
    );
    expect(group.avgHeartRate).toBe((150 * 1000 + 120 * 3000) / 4000);
  });

  test('heart rate with no elapsed time to weight it by is missing, not NaN', () => {
    const group = onlyGroup(
      groupRows([
        leg(10, 0, { avgHeartRate: 150, elapsedTime: 0 }),
        leg(10, 2, { avgHeartRate: 120, elapsedTime: null }),
      ]),
    );
    expect(group.avgHeartRate).toBeNull();
  });

  test('one leg alone stays an ordinary row, marked with its kind for a badge', () => {
    const run = leg(10, 4, {}, 'duathlon');
    expect(groupRows([single(1, 100), run])).toEqual([
      { type: 'activity', row: single(1, 100), kind: null },
      { type: 'activity', row: run, kind: 'duathlon' },
    ]);
  });

  test('legs of two files make two groups', () => {
    const entries = groupRows([...triathlon(20), ...triathlon(10)]);
    expect(shape(entries)).toEqual(['g20', 'g10']);
  });
});

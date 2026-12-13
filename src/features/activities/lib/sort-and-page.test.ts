import { describe, expect, test } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { groupRows, type ListEntry } from './group-rows';
import {
  clampPageSize,
  CUSTOM_PAGE_SIZE,
  paginateRows,
  resolvePageSize,
  sortActivities,
} from './sort-and-page';

function row(id: number, overrides: Partial<ActivityRow> = {}): ActivityRow {
  return {
    id,
    startTimeUtc: 1_700_000_000 + id * 3600,
    utcOffsetS: 0,
    sport: 'running',
    subSport: null,
    distance: id * 1000,
    movingTime: id * 600,
    elapsedTime: id * 650,
    avgHeartRate: 130 + id,
    ascent: id * 10,
    multisport: null,
    ...overrides,
  };
}

/** Leg `sessionIndex` of a triathlon whose leg 0 has id 100. */
function leg(sessionIndex: number, overrides: Partial<ActivityRow> = {}): ActivityRow {
  return row(100 + sessionIndex, {
    startTimeUtc: 1_700_000_000 + 2.5 * 3600 + sessionIndex * 60,
    multisport: { kind: 'triathlon', firstLegId: 100, legCount: 3, sessionIndex },
    ...overrides,
  });
}

function entryId(entry: ListEntry): number | string {
  return entry.type === 'group' ? `g${String(entry.group.firstLegId)}` : entry.row.id;
}

/** Groups, sorts and names each entry: an activity by id, a group as `g<first leg id>`. */
function sorted(
  rows: ActivityRow[],
  sort: Parameters<typeof sortActivities>[1],
): (number | string)[] {
  return sortActivities(groupRows(rows), sort).map(entryId);
}

describe('sortActivities', () => {
  test('sorts by date newest or oldest first', () => {
    const rows = [row(1), row(3), row(2)];
    expect(sorted(rows, { field: 'date', direction: 'desc' })).toEqual([3, 2, 1]);
    expect(sorted(rows, { field: 'date', direction: 'asc' })).toEqual([1, 2, 3]);
  });

  test('sorts numerically by distance and puts missing or zero distance last', () => {
    const rows = [
      row(1, { distance: 2000 }),
      row(2, { distance: null }),
      row(3, { distance: 12000 }),
      row(4, { distance: 0 }),
    ];
    expect(sorted(rows, { field: 'distance', direction: 'desc' })).toEqual([3, 1, 4, 2]);
    expect(sorted(rows, { field: 'distance', direction: 'asc' })).toEqual([1, 3, 4, 2]);
  });

  test('sorts by local start time, offset included', () => {
    // Local 01:16:40 against local 00:33:20: the later local start is newer.
    const rows = [row(1, { startTimeUtc: 1000, utcOffsetS: 3600 }), row(2, { startTimeUtc: 2000 })];
    expect(sorted(rows, { field: 'date', direction: 'desc' })).toEqual([1, 2]);
  });

  test('a missing value sorts last whatever the ids', () => {
    const rows = [row(1, { distance: 1000 }), row(2, { distance: null })];
    for (const order of [rows, [...rows].reverse()]) {
      expect(sorted(order, { field: 'distance', direction: 'desc' })).toEqual([1, 2]);
      expect(sorted(order, { field: 'distance', direction: 'asc' })).toEqual([1, 2]);
    }
  });

  test('sorts by sport name and avg heart rate', () => {
    const rows = [
      row(1, { sport: 'walking', avgHeartRate: 110 }),
      row(2, { sport: 'cycling', avgHeartRate: null }),
      row(3, { sport: 'running', avgHeartRate: 155 }),
    ];
    expect(sorted(rows, { field: 'sport', direction: 'asc' })).toEqual([2, 3, 1]);
    expect(sorted(rows, { field: 'heartRate', direction: 'desc' })).toEqual([3, 1, 2]);
  });
});

describe('sortActivities with a multisport group (add-multisport-activities D9)', () => {
  // Legs of 4, 0 and 5 km: 9 km together, each shorter than every single activity.
  const legs = [
    leg(2, { distance: 5000, movingTime: 1500, elapsedTime: 1500, avgHeartRate: 150 }),
    leg(1, { distance: null, movingTime: 60, elapsedTime: 60, avgHeartRate: null }),
    leg(0, { distance: 4000, movingTime: 1000, elapsedTime: 500, avgHeartRate: 120 }),
  ];
  const singles = [
    row(10, { distance: 10_000, movingTime: 2000, avgHeartRate: 160, sport: 'walking' }),
    row(8, { distance: 8000, movingTime: 3000, avgHeartRate: 130, sport: 'running' }),
  ];
  const rows = [...singles, ...legs];

  test('sorts as one row by its summed distance and moving time', () => {
    expect(sorted(rows, { field: 'distance', direction: 'desc' })).toEqual([10, 'g100', 8]);
    expect(sorted(rows, { field: 'duration', direction: 'asc' })).toEqual([10, 'g100', 8]);
  });

  test('sorts by its weighted heart rate and by its kind name', () => {
    // (150 * 1500 + 120 * 500) / 2000 = 142.5, between 130 and 160.
    expect(sorted(rows, { field: 'heartRate', direction: 'desc' })).toEqual([10, 'g100', 8]);
    expect(sorted(rows, { field: 'sport', direction: 'asc' })).toEqual([8, 'g100', 10]);
  });

  test('sorts by the first leg’s start, whatever the later legs’ starts', () => {
    const between = row(9, { startTimeUtc: 1_700_000_000 + 2.5 * 3600 + 30 });
    expect(sorted([between, ...legs], { field: 'date', direction: 'desc' })).toEqual([9, 'g100']);
    expect(sorted([between, ...legs], { field: 'date', direction: 'asc' })).toEqual(['g100', 9]);
  });

  test('a group counts as one row on a page, so it is never split', () => {
    const entries = sortActivities(groupRows(rows), { field: 'date', direction: 'desc' });
    expect(paginateRows(entries, 1, 2).items.map(entryId)).toEqual([10, 8]);
    const last = paginateRows(entries, 2, 2);
    expect(last.total).toBe(3);
    expect(last.items.map(entryId)).toEqual(['g100']);
    expect(last.items[0]?.type === 'group' ? last.items[0].group.legs : []).toHaveLength(3);
  });
});

describe('paginateRows and page sizes', () => {
  test('defaults to 10 rows, supports increments of 5, and clamps custom values', () => {
    expect(resolvePageSize('10', 10)).toBe(10);
    expect(resolvePageSize('15', 10)).toBe(15);
    expect(resolvePageSize(CUSTOM_PAGE_SIZE, 23)).toBe(23);
    expect(clampPageSize(0)).toBe(1);
    expect(clampPageSize(999)).toBe(500);
  });

  test('slices rows and clamps out-of-range page numbers', () => {
    const items = Array.from({ length: 23 }, (_, i) => i + 1);
    const first = paginateRows(items, 1, 10);
    expect(first).toEqual({
      items: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      page: 1,
      totalPages: 3,
      start: 1,
      end: 10,
      total: 23,
    });
    const clamped = paginateRows(items, 99, 10);
    expect(clamped.page).toBe(3);
    expect(clamped.items).toEqual([21, 22, 23]);
    expect(clamped.start).toBe(21);
    expect(clamped.end).toBe(23);
  });
});

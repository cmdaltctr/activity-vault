import { describe, expect, test } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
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
    ...overrides,
  };
}

describe('sortActivities', () => {
  test('sorts by date newest or oldest first', () => {
    const rows = [row(1), row(3), row(2)];
    expect(sortActivities(rows, { field: 'date', direction: 'desc' }).map((r) => r.id)).toEqual([
      3, 2, 1,
    ]);
    expect(sortActivities(rows, { field: 'date', direction: 'asc' }).map((r) => r.id)).toEqual([
      1, 2, 3,
    ]);
  });

  test('sorts numerically by distance and puts missing or zero distance last', () => {
    const rows = [
      row(1, { distance: 2000 }),
      row(2, { distance: null }),
      row(3, { distance: 12000 }),
      row(4, { distance: 0 }),
    ];
    expect(sortActivities(rows, { field: 'distance', direction: 'desc' }).map((r) => r.id)).toEqual(
      [3, 1, 4, 2],
    );
    expect(sortActivities(rows, { field: 'distance', direction: 'asc' }).map((r) => r.id)).toEqual([
      1, 3, 4, 2,
    ]);
  });

  test('sorts by sport name and avg heart rate', () => {
    const rows = [
      row(1, { sport: 'walking', avgHeartRate: 110 }),
      row(2, { sport: 'cycling', avgHeartRate: null }),
      row(3, { sport: 'running', avgHeartRate: 155 }),
    ];
    expect(sortActivities(rows, { field: 'sport', direction: 'asc' }).map((r) => r.id)).toEqual([
      2, 3, 1,
    ]);
    expect(
      sortActivities(rows, { field: 'heartRate', direction: 'desc' }).map((r) => r.id),
    ).toEqual([3, 1, 2]);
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

import { describe, expect, test } from 'vitest';

import {
  formatDayMonthYear,
  hasDateBounds,
  NO_DATE_BOUNDS,
  withEnd,
  withStart,
  type DateBounds,
} from './date-bounds';

test('dates are shown day first with a two-digit year', () => {
  expect(formatDayMonthYear('2026-02-03')).toBe('03/02/26');
  expect(formatDayMonthYear('1999-12-31')).toBe('31/12/99');
});

describe('date bounds', () => {
  test('no dates means no bounds; either side alone counts', () => {
    expect(hasDateBounds(NO_DATE_BOUNDS)).toBe(false);
    expect(hasDateBounds({ start: '2026-01-01', end: null })).toBe(true);
    expect(hasDateBounds({ start: null, end: '2026-01-01' })).toBe(true);
  });

  test('a start on or before the end keeps the end', () => {
    const bounds: DateBounds = { start: null, end: '2026-03-31' };
    expect(withStart(bounds, '2026-03-01')).toEqual({ start: '2026-03-01', end: '2026-03-31' });
    expect(withStart(bounds, '2026-03-31')).toEqual({ start: '2026-03-31', end: '2026-03-31' });
  });

  test('a start after the end clears the end', () => {
    const bounds: DateBounds = { start: '2026-03-01', end: '2026-03-31' };
    expect(withStart(bounds, '2026-04-01')).toEqual({ start: '2026-04-01', end: null });
  });

  test('clearing the start keeps the end', () => {
    const bounds: DateBounds = { start: '2026-03-01', end: '2026-03-31' };
    expect(withStart(bounds, null)).toEqual({ start: null, end: '2026-03-31' });
  });

  test('setting or clearing the end keeps the start', () => {
    const bounds: DateBounds = { start: '2026-03-01', end: null };
    expect(withEnd(bounds, '2026-03-10')).toEqual({ start: '2026-03-01', end: '2026-03-10' });
    expect(withEnd({ start: '2026-03-01', end: '2026-03-10' }, null)).toEqual(bounds);
  });
});

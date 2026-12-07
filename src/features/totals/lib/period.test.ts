import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  canStepNext,
  currentState,
  periodTitle,
  setView,
  step,
  toPeriod,
  type PeriodState,
} from './period';

// The clock is the Mac's local clock. `new Date(y, m, d, h, min)` builds a local time, so
// these tests mean the same thing under any TZ.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0)); // 6 December 2026, 09:00 local
});

afterEach(() => {
  vi.useRealTimers();
});

const month = (year: number, m: number): PeriodState => ({ view: 'month', year, month: m });
const year = (y: number, m: number): PeriodState => ({ view: 'year', year: y, month: m });

describe('currentState (spec activity-totals, "Current month")', () => {
  test('opens on the current local month in the month view', () => {
    expect(currentState()).toEqual(month(2026, 12));
  });

  test('uses the local clock, not UTC: 00:30 on 1 January is January', () => {
    vi.setSystemTime(new Date(2027, 0, 1, 0, 30));
    expect(currentState()).toEqual(month(2027, 1));
  });

  test('23:30 on 31 January is still January', () => {
    vi.setSystemTime(new Date(2027, 0, 31, 23, 30));
    expect(currentState()).toEqual(month(2027, 1));
  });
});

describe('step in the month view (spec "Previous month")', () => {
  test('previous goes to the month before', () => {
    expect(step(month(2026, 12), -1)).toEqual(month(2026, 11));
  });

  test('previous from January goes to December of the year before', () => {
    expect(step(month(2019, 1), -1)).toEqual(month(2018, 12));
  });

  test('next from December goes to January of the next year', () => {
    expect(step(month(2019, 12), 1)).toEqual(month(2020, 1));
  });

  test('next stops at the current month', () => {
    expect(step(month(2026, 11), 1)).toEqual(month(2026, 12));
    expect(step(month(2026, 12), 1)).toEqual(month(2026, 12));
  });
});

describe('step in the year view (spec "Year view")', () => {
  test('previous goes to the year before and keeps the month', () => {
    expect(step(year(2026, 12), -1)).toEqual(year(2025, 12));
  });

  test('next goes to the year after', () => {
    expect(step(year(2019, 3), 1)).toEqual(year(2020, 3));
  });

  test('away from the current year the month is kept, even a later one', () => {
    vi.setSystemTime(new Date(2026, 2, 15)); // March 2026
    expect(step(year(2020, 10), -1)).toEqual(year(2019, 10));
    expect(step(year(2019, 10), 1)).toEqual(year(2020, 10));
  });

  test('next stops at the current year', () => {
    expect(step(year(2026, 12), 1)).toEqual(year(2026, 12));
  });

  test('next into the current year pulls a later month back to the current month', () => {
    vi.setSystemTime(new Date(2026, 2, 15)); // March 2026
    expect(step(year(2025, 10), 1)).toEqual(year(2026, 3));
    expect(step(year(2025, 2), 1)).toEqual(year(2026, 2));
  });
});

describe('canStepNext (spec "Month and year navigation")', () => {
  test('month view: false on the current month, true before it', () => {
    expect(canStepNext(month(2026, 12))).toBe(false);
    expect(canStepNext(month(2026, 11))).toBe(true);
    expect(canStepNext(month(2025, 12))).toBe(true);
  });

  test('month view: a later month of an earlier year can still move', () => {
    vi.setSystemTime(new Date(2026, 2, 15)); // March 2026
    expect(canStepNext(month(2025, 12))).toBe(true);
    expect(canStepNext(month(2026, 2))).toBe(true);
    expect(canStepNext(month(2026, 3))).toBe(false);
  });

  test('year view: false on the current year, true before it', () => {
    expect(canStepNext(year(2026, 1))).toBe(false);
    expect(canStepNext(year(2025, 12))).toBe(true);
  });

  test('the clock is read on each call, so a new month opens up', () => {
    const state = month(2026, 12);
    expect(canStepNext(state)).toBe(false);
    vi.setSystemTime(new Date(2027, 0, 1, 0, 1));
    expect(canStepNext(state)).toBe(true);
  });
});

describe('setView', () => {
  test('switches between month and year and keeps year and month', () => {
    expect(setView(month(2019, 3), 'year')).toEqual(year(2019, 3));
    expect(setView(year(2019, 3), 'month')).toEqual(month(2019, 3));
  });
});

describe('toPeriod (the get_totals input)', () => {
  test('month view sends kind month with year and month', () => {
    expect(toPeriod(month(2019, 2))).toEqual({ kind: 'month', year: 2019, month: 2 });
  });

  test('year view sends kind year with the year only', () => {
    expect(toPeriod(year(2019, 2))).toEqual({ kind: 'year', year: 2019 });
  });
});

describe('periodTitle', () => {
  test('month view shows the month and year', () => {
    expect(periodTitle(month(2019, 3))).toBe('March 2019');
  });

  test('year view shows the year', () => {
    expect(periodTitle(year(2019, 3))).toBe('2019');
  });

  test('all time view uses full range, disables stepping, and titles All time', () => {
    const all = setView(month(2019, 3), 'all');
    expect(periodTitle(all)).toBe('All time');
    expect(canStepNext(all)).toBe(false);
    expect(step(all, -1)).toEqual(all);
    expect(toPeriod(all)).toEqual({ kind: 'range', from: '1970-01-01', to: '2099-12-31' });
  });
});

import { env } from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import {
  MONTH_NAMES,
  WEEKDAY_LABELS,
  addDays,
  endOfIsoWeek,
  formatIsoDate,
  formatPeriodLabel,
  monthOwnRange,
  parseIsoDate,
  periodRange,
  shiftPeriod,
  startOfIsoWeek,
  todayLocalDate,
} from './dates';

describe('calendar constants', () => {
  test('WEEKDAY_LABELS runs Monday to Sunday', () => {
    expect(WEEKDAY_LABELS).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  });

  test('MONTH_NAMES lists all twelve months in order', () => {
    expect(MONTH_NAMES).toEqual([
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ]);
  });
});

describe('parseIsoDate and formatIsoDate', () => {
  test('parses valid YYYY-MM-DD strings including leap days', () => {
    expect(parseIsoDate('2026-12-07')).toEqual({ year: 2026, month: 12, day: 7 });
    expect(parseIsoDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 });
    expect(parseIsoDate('2026-01-01')).toEqual({ year: 2026, month: 1, day: 1 });
  });

  test.each([
    '2026-1-1',
    '2026/01/01',
    'not-a-date',
    '',
    '2026-02-29',
    '2026-02-30',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
  ])('parseIsoDate rejects invalid date "%s"', (bad) => {
    expect(() => parseIsoDate(bad)).toThrow(RangeError);
  });

  test('formatIsoDate zero-pads month, day, and year', () => {
    expect(formatIsoDate(2026, 3, 5)).toBe('2026-03-05');
    expect(formatIsoDate(2024, 2, 29)).toBe('2024-02-29');
    expect(formatIsoDate(2026, 12, 31)).toBe('2026-12-31');
  });

  test('formatIsoDate rejects non-integer or impossible calendar dates', () => {
    expect(() => formatIsoDate(2026, 2, 29)).toThrow(RangeError);
    expect(() => formatIsoDate(2026, 13, 1)).toThrow(RangeError);
    expect(() => formatIsoDate(2026, 1, 0)).toThrow(RangeError);
    expect(() => formatIsoDate(2026.5, 1, 1)).toThrow(RangeError);
  });
});

describe('todayLocalDate', () => {
  test('formats the local calendar date of the provided Date', () => {
    const sample = new Date(2026, 0, 5, 23, 59, 0);
    expect(todayLocalDate(sample)).toBe('2026-01-05');
  });

  test('returns a valid YYYY-MM-DD string when called with no argument', () => {
    const today = todayLocalDate();
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(() => parseIsoDate(today)).not.toThrow();
  });
});

describe('addDays', () => {
  test('adds and subtracts days across month, year, leap-day, and DST boundaries', () => {
    expect(addDays('2026-12-07', 0)).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    // UK and US DST transitions in 2026.
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    expect(addDays('2026-10-31', 2)).toBe('2026-11-02');
  });

  test('rejects non-integer deltas', () => {
    expect(() => addDays('2026-12-07', 1.5)).toThrow(RangeError);
    expect(() => addDays('2026-12-07', Number.NaN)).toThrow(RangeError);
  });
});

describe('startOfIsoWeek and endOfIsoWeek', () => {
  test('maps every day in a Monday-to-Sunday week to the same bounds', () => {
    const days = [
      '2026-12-07', // Mon
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13', // Sun
    ];
    for (const day of days) {
      expect(startOfIsoWeek(day)).toBe('2026-12-07');
      expect(endOfIsoWeek(day)).toBe('2026-12-13');
    }
  });

  test('handles weeks spanning a month or year boundary', () => {
    expect(startOfIsoWeek('2026-12-06')).toBe('2026-11-30');
    expect(endOfIsoWeek('2026-12-06')).toBe('2026-12-06');
    expect(startOfIsoWeek('2026-01-01')).toBe('2025-12-29');
    expect(endOfIsoWeek('2026-01-01')).toBe('2026-01-04');
  });
});

describe('shiftPeriod', () => {
  test('week shifts by +/- 7 days', () => {
    expect(shiftPeriod('2026-12-07', 'week', 1)).toBe('2026-12-14');
    expect(shiftPeriod('2026-12-07', 'week', -1)).toBe('2026-11-30');
    expect(shiftPeriod('2026-12-28', 'week', 1)).toBe('2027-01-04');
  });

  test('month shifts by +/- 1 month and clamps month-end days', () => {
    expect(shiftPeriod('2026-01-31', 'month', 1)).toBe('2026-02-28');
    expect(shiftPeriod('2026-02-28', 'month', 1)).toBe('2026-03-28');
    expect(shiftPeriod('2024-01-31', 'month', 1)).toBe('2024-02-29');
    expect(shiftPeriod('2026-03-31', 'month', -1)).toBe('2026-02-28');
    expect(shiftPeriod('2026-12-15', 'month', 1)).toBe('2027-01-15');
    expect(shiftPeriod('2026-01-15', 'month', -1)).toBe('2025-12-15');
  });

  test('year shifts by +/- 1 year and clamps Feb 29 to Feb 28', () => {
    expect(shiftPeriod('2024-02-29', 'year', 1)).toBe('2025-02-28');
    expect(shiftPeriod('2024-02-29', 'year', -1)).toBe('2023-02-28');
    expect(shiftPeriod('2026-12-07', 'year', 1)).toBe('2027-12-07');
  });
});

describe('monthOwnRange and periodRange', () => {
  test('monthOwnRange returns the exact first and last day of a month', () => {
    expect(monthOwnRange(2026, 2)).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(monthOwnRange(2024, 2)).toEqual({ startDate: '2024-02-01', endDate: '2024-02-29' });
    expect(monthOwnRange(2026, 4)).toEqual({ startDate: '2026-04-01', endDate: '2026-04-30' });
    expect(monthOwnRange(2026, 12)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
  });

  test('monthOwnRange rejects out-of-range months', () => {
    expect(() => monthOwnRange(2026, 0)).toThrow(RangeError);
    expect(() => monthOwnRange(2026, 13)).toThrow(RangeError);
  });

  test('periodRange returns Mon..Sun for week', () => {
    expect(periodRange('2026-12-09', 'week')).toEqual({
      startDate: '2026-12-07',
      endDate: '2026-12-13',
    });
  });

  test('periodRange for month spans all displayed grid weeks including spillover days', () => {
    // 4-week month: Feb 2021 starts on Monday and ends on Sunday.
    expect(periodRange('2021-02-14', 'month')).toEqual({
      startDate: '2021-02-01',
      endDate: '2021-02-28',
    });
    // 5-week month: Dec 2026 starts on Tuesday and ends on Thursday.
    expect(periodRange('2026-12-07', 'month')).toEqual({
      startDate: '2026-11-30',
      endDate: '2027-01-03',
    });
    // 6-week month: Mar 2026 starts on Sunday and ends on Tuesday.
    expect(periodRange('2026-03-15', 'month')).toEqual({
      startDate: '2026-02-23',
      endDate: '2026-04-05',
    });
  });

  test('periodRange returns full calendar year for year view', () => {
    expect(periodRange('2026-06-15', 'year')).toEqual({
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
  });
});

describe('formatPeriodLabel', () => {
  test('formats same-month, cross-month, and cross-year weeks with en-dash', () => {
    expect(formatPeriodLabel('2025-12-03', 'week')).toBe('1–7 Dec 2025');
    expect(formatPeriodLabel('2026-12-09', 'week')).toBe('7–13 Dec 2026');
    expect(formatPeriodLabel('2026-12-02', 'week')).toBe('30 Nov – 6 Dec 2026');
    expect(formatPeriodLabel('2026-12-30', 'week')).toBe('28 Dec 2026 – 3 Jan 2027');
  });

  test('formats month and year views cleanly without em dashes', () => {
    expect(formatPeriodLabel('2026-12-07', 'month')).toBe('December 2026');
    expect(formatPeriodLabel('2026-01-01', 'month')).toBe('January 2026');
    expect(formatPeriodLabel('2026-12-07', 'year')).toBe('2026');
    expect(formatPeriodLabel('2026-12-30', 'week')).not.toContain('—');
  });
});

describe('timezone independence across Europe/London and America/Los_Angeles', () => {
  const saved = env.TZ;
  afterEach(() => {
    if (saved === undefined) delete env.TZ;
    else env.TZ = saved;
  });

  test.each(['Europe/London', 'America/Los_Angeles'])(
    'produces identical calendar ranges and labels under TZ=%s',
    (tz) => {
      env.TZ = tz;
      expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
      expect(startOfIsoWeek('2026-03-29')).toBe('2026-03-23');
      expect(endOfIsoWeek('2026-03-29')).toBe('2026-03-29');
      expect(shiftPeriod('2026-01-31', 'month', 1)).toBe('2026-02-28');
      expect(periodRange('2026-12-07', 'month')).toEqual({
        startDate: '2026-11-30',
        endDate: '2027-01-03',
      });
      expect(formatPeriodLabel('2026-12-30', 'week')).toBe('28 Dec 2026 – 3 Jan 2027');
    },
  );
});

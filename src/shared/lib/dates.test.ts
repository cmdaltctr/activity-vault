import { env } from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import {
  formatDuration,
  formatLapDuration,
  formatLocalDate,
  formatLocalTime,
  formatMonthYear,
  monthShort,
} from './dates';
import { DASH } from './units';

const HOUR = 3600;
const unix = (iso: string): number => Date.parse(iso) / 1000;

describe('formatLocalDate and formatLocalTime (local start = UTC start + offset)', () => {
  // 2019-01-31 16:30 UTC is 2019-02-01 00:30 in UTC+8.
  const start = unix('2019-01-31T16:30:00Z');

  test('uses the recorded offset, so the date crosses midnight with it', () => {
    expect(formatLocalDate(start, 8 * HOUR)).toBe('1 Feb 2019');
    expect(formatLocalTime(start, 8 * HOUR)).toBe('00:30');
  });

  test('a zero offset shows the UTC date and time', () => {
    expect(formatLocalDate(start, 0)).toBe('31 Jan 2019');
    expect(formatLocalTime(start, 0)).toBe('16:30');
  });

  test('a negative offset moves back', () => {
    expect(formatLocalDate(unix('2019-03-10T02:15:00Z'), -5 * HOUR)).toBe('9 Mar 2019');
    expect(formatLocalTime(unix('2019-03-10T02:15:00Z'), -5 * HOUR)).toBe('21:15');
  });

  test('time is 24-hour with two-digit hours', () => {
    expect(formatLocalTime(unix('2019-07-07T07:05:00Z'), 0)).toBe('07:05');
    expect(formatLocalTime(unix('2019-07-07T23:59:00Z'), 0)).toBe('23:59');
  });
});

describe('the local date does not depend on the Mac time zone', () => {
  const saved = env.TZ;
  afterEach(() => {
    if (saved === undefined) delete env.TZ;
    else env.TZ = saved;
  });

  test.each([
    ['America/Los_Angeles', 8 * 60],
    ['Asia/Tokyo', -9 * 60],
  ])('under TZ=%s', (tz, expectedMinutes) => {
    env.TZ = tz;
    // Proves the process zone really changed (getTimezoneOffset is UTC minus local).
    expect(new Date('2019-01-15T00:00:00Z').getTimezoneOffset()).toBe(expectedMinutes);
    const start = unix('2019-01-31T16:30:00Z');
    expect(formatLocalDate(start, 8 * HOUR)).toBe('1 Feb 2019');
    expect(formatLocalTime(start, 8 * HOUR)).toBe('00:30');
  });
});

describe('formatDuration (activities, h:mm)', () => {
  test.each([
    [0, '0:00'],
    [5 * 60, '0:05'],
    [HOUR + 2 * 60 + 5, '1:02'],
    [HOUR - 1, '1:00'],
    [29, '0:00'],
    [30, '0:01'],
    [125 * HOUR + 7 * 60, '125:07'],
  ])('%d s is "%s"', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  test('missing is a dash', () => {
    expect(formatDuration(null)).toBe(DASH);
  });
});

describe('formatLapDuration (laps, m:ss, or h:mm:ss from an hour, spec activity-detail "Laps")', () => {
  test.each([
    [0, '0:00'],
    [59, '0:59'],
    [61, '1:01'],
    [9 * 60 + 5.4, '9:05'],
    [59 * 60 + 59.4, '59:59'],
    [59 * 60 + 59.6, '1:00:00'],
    [HOUR + 2 * 60 + 3, '1:02:03'],
    [10 * HOUR, '10:00:00'],
  ])('%d s is "%s"', (seconds, text) => {
    expect(formatLapDuration(seconds)).toBe(text);
  });

  test('missing is a dash', () => {
    expect(formatLapDuration(null)).toBe(DASH);
  });
});

describe('month and year labels for totals', () => {
  test('formatMonthYear names the month in full', () => {
    expect(formatMonthYear(2019, 3)).toBe('March 2019');
    expect(formatMonthYear(2026, 12)).toBe('December 2026');
    expect(formatMonthYear(2020, 1)).toBe('January 2020');
  });

  test('every month has its full name, January first', () => {
    const names = Array.from({ length: 12 }, (_, index) => formatMonthYear(2019, index + 1));
    expect(names).toEqual([
      'January 2019',
      'February 2019',
      'March 2019',
      'April 2019',
      'May 2019',
      'June 2019',
      'July 2019',
      'August 2019',
      'September 2019',
      'October 2019',
      'November 2019',
      'December 2019',
    ]);
  });

  test('monthShort gives three-letter chart axis labels, January first', () => {
    const labels = Array.from({ length: 12 }, (_, index) => monthShort(index + 1));
    expect(labels).toEqual([
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ]);
  });
});

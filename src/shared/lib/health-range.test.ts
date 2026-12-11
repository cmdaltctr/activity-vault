import { describe, expect, test } from 'vitest';

import { isHealthRange } from './use-health-date-state';
import {
  addUtcDays,
  addUtcYears,
  canStepNext,
  expectedStartDate,
  formatCalendarDate,
  formatRangeLabel,
  rangeStepUnit,
  rangeSubtitle,
  stepEndDate,
  todayIso,
} from './health-range';

describe('UTC calendar stepping', () => {
  test('addUtcDays steps across month, year and leap boundaries cleanly', () => {
    expect(addUtcDays('2026-12-06', -1)).toBe('2026-12-05');
    expect(addUtcDays('2026-12-06', -6)).toBe('2026-11-30');
    expect(addUtcDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addUtcDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addUtcDays('2025-03-01', -1)).toBe('2025-02-28');
    // Crosses US/UK DST boundaries in March and October without shifting by a day.
    expect(addUtcDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addUtcDays('2026-10-24', 2)).toBe('2026-10-26');
  });

  test('addUtcYears steps by calendar year and clamps Feb 29 on non-leap years', () => {
    expect(addUtcYears('2026-12-06', -1)).toBe('2025-12-06');
    expect(addUtcYears('2025-12-06', 1)).toBe('2026-12-06');
    expect(addUtcYears('2024-02-29', -1)).toBe('2023-02-28');
    expect(addUtcYears('2024-02-29', 1)).toBe('2025-02-28');
    expect(addUtcYears('2024-02-29', 4)).toBe('2028-02-29');
  });

  test('stepEndDate steps backward and forward by each HealthRange and clamps at today', () => {
    const today = '2026-12-06';
    expect(stepEndDate(today, 'day1', -1, today)).toBe('2026-12-05');
    expect(stepEndDate('2026-12-05', 'day1', 1, today)).toBe(today);
    expect(stepEndDate(today, 'day1', 1, today)).toBe(today);

    expect(stepEndDate(today, 'days7', -1, today)).toBe('2026-11-29');
    expect(stepEndDate('2026-12-03', 'days7', 1, today)).toBe(today);

    expect(stepEndDate(today, 'weeks4', -1, today)).toBe('2026-11-08');
    expect(stepEndDate('2026-11-20', 'weeks4', 1, today)).toBe(today);

    expect(stepEndDate(today, 'year1', -1, today)).toBe('2025-12-06');
    expect(stepEndDate('2026-06-01', 'year1', 1, today)).toBe(today);
  });

  test('canStepNext is false at or past today and true in the past', () => {
    expect(canStepNext('2026-12-06', '2026-12-06')).toBe(false);
    expect(canStepNext('2026-12-07', '2026-12-06')).toBe(false);
    expect(canStepNext('2026-12-05', '2026-12-06')).toBe(true);
  });
});

describe('range formatting and labels', () => {
  test('expectedStartDate aligns with the Rust query windows', () => {
    expect(expectedStartDate('2026-12-06', 'day1')).toBe('2026-12-06');
    expect(expectedStartDate('2026-12-06', 'days7')).toBe('2026-11-30');
    expect(expectedStartDate('2026-12-06', 'weeks4')).toBe('2026-11-09');
    expect(expectedStartDate('2026-12-06', 'year1')).toBe('2025-12-08');
  });

  test('formats single dates and date ranges cleanly', () => {
    expect(formatCalendarDate('2026-12-06')).toBe('6 Dec 2026');
    expect(formatCalendarDate('2025-01-05')).toBe('5 Jan 2025');
    expect(formatRangeLabel('2026-12-06', '2026-12-06', 'day1')).toBe('6 Dec 2026');
    expect(formatRangeLabel('2025-12-08', '2026-12-06', 'year1')).toBe('8 Dec 2025 – 6 Dec 2026');
    expect(formatRangeLabel('2026-11-30', '2026-12-06', 'days7')).toBe('30 Nov 2026 – 6 Dec 2026');
  });

  test('returns expected subtitles, step units, and range guards', () => {
    expect(rangeSubtitle('day1')).toBe('Hourly Heart Rate');
    expect(rangeSubtitle('days7')).toBe('Daily Heart Rate');
    expect(rangeSubtitle('weeks4')).toBe('Daily Heart Rate');
    expect(rangeSubtitle('year1')).toBe('Weekly Averages');

    expect(rangeStepUnit('day1')).toBe('day');
    expect(rangeStepUnit('days7')).toBe('7 days');
    expect(rangeStepUnit('weeks4')).toBe('4 weeks');
    expect(rangeStepUnit('year1')).toBe('year');

    expect(isHealthRange('day1')).toBe(true);
    expect(isHealthRange('days7')).toBe(true);
    expect(isHealthRange('weeks4')).toBe(true);
    expect(isHealthRange('year1')).toBe(true);
    expect(isHealthRange('month')).toBe(false);
  });

  test('todayIso formats a local Date as YYYY-MM-DD', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(todayIso(new Date(2026, 11, 6, 0, 1))).toBe('2026-12-06');
    expect(todayIso(new Date(999, 0, 2))).toBe('0999-01-02');
  });
});

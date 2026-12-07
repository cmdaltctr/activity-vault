import { describe, expect, test } from 'vitest';

import {
  addDays,
  addYears,
  canStepNext,
  defaultRangeStart,
  effectiveGrouping,
  formatDateDisplay,
  formatDateRangeLabel,
  formatIsoDate,
  isInPast,
  parseIsoDate,
  stepEndDate,
  todayIso,
} from './range';

describe('ISO date parsing and UTC arithmetic', () => {
  test('parses and formats valid ISO dates and rejects invalid ones', () => {
    expect(parseIsoDate('2026-12-06')).toEqual({ year: 2026, month: 12, day: 6 });
    expect(formatIsoDate(2026, 1, 5)).toBe('2026-01-05');
    expect(() => parseIsoDate('2026/12/06')).toThrow('Invalid ISO date');
  });

  test('todayIso uses local calendar date fields', () => {
    expect(todayIso(new Date(2026, 11, 6, 23, 59))).toBe('2026-12-06');
    expect(todayIso(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01');
  });

  test('addDays crosses month, year, leap-day and DST boundaries accurately', () => {
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30'); // UK spring DST day
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26'); // UK autumn DST day
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29'); // leap year
    expect(addDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2026-12-06', -27)).toBe('2026-11-09');
  });

  test('addYears clamps 29 Feb to 28 Feb when target year is not a leap year', () => {
    expect(addYears('2024-02-29', 1)).toBe('2025-02-28');
    expect(addYears('2024-02-29', -1)).toBe('2023-02-28');
    expect(addYears('2024-02-29', 4)).toBe('2028-02-29');
    expect(addYears('2026-12-06', -1)).toBe('2025-12-06');
  });
});

describe('stepping and boundary guards', () => {
  const today = '2026-12-06';

  test('canStepNext and isInPast are false on today and true before today', () => {
    expect(canStepNext(today, today)).toBe(false);
    expect(isInPast(today, today)).toBe(false);
    expect(canStepNext('2026-12-07', today)).toBe(false);
    expect(canStepNext('2026-12-05', today)).toBe(true);
    expect(isInPast('2026-12-05', today)).toBe(true);
  });

  test('steps backward by the exact window for each range', () => {
    expect(stepEndDate(today, 'day1', -1, today)).toBe('2026-12-05');
    expect(stepEndDate(today, 'days7', -1, today)).toBe('2026-11-29');
    expect(stepEndDate(today, 'weeks4', -1, today)).toBe('2026-11-08');
    expect(stepEndDate(today, 'year1', -1, today)).toBe('2025-12-06');
  });

  test('steps forward without overshooting today', () => {
    expect(stepEndDate(today, 'day1', 1, today)).toBe(today);
    expect(stepEndDate('2026-12-05', 'day1', 1, today)).toBe(today);
    expect(stepEndDate('2026-12-03', 'days7', 1, today)).toBe(today); // clamped
    expect(stepEndDate('2026-11-20', 'days7', 1, today)).toBe('2026-11-27');
    expect(stepEndDate('2026-11-08', 'weeks4', 1, today)).toBe(today);
    expect(stepEndDate('2025-12-06', 'year1', 1, today)).toBe(today);
    expect(stepEndDate('2026-06-01', 'year1', 1, today)).toBe(today); // clamped
  });
});

describe('grouping and date range labels', () => {
  test('effectiveGrouping uses daily for non-year ranges and respects year toggle on year1', () => {
    expect(effectiveGrouping('day1', 'monthly')).toBe('daily');
    expect(effectiveGrouping('days7', 'weekly')).toBe('daily');
    expect(effectiveGrouping('weeks4', 'monthly')).toBe('daily');
    expect(effectiveGrouping('year1', 'weekly')).toBe('weekly');
    expect(effectiveGrouping('year1', 'monthly')).toBe('monthly');
  });

  test('defaultRangeStart matches vault-core range rules', () => {
    expect(defaultRangeStart('2026-12-06', 'day1', 'daily')).toBe('2026-12-06');
    expect(defaultRangeStart('2026-12-06', 'days7', 'daily')).toBe('2026-11-30');
    expect(defaultRangeStart('2026-12-06', 'weeks4', 'daily')).toBe('2026-11-09');
    // 2026-12-06 is Sunday -> week Monday is 2026-11-30 -> minus 51 weeks = 2025-12-08
    expect(defaultRangeStart('2026-12-06', 'year1', 'weekly')).toBe('2025-12-08');
    // Monthly: 11 months before 2026-12-01 = 2026-01-01
    expect(defaultRangeStart('2026-12-06', 'year1', 'monthly')).toBe('2026-01-01');
    expect(defaultRangeStart('2026-12-06', 'year1', 'daily')).toBe('2025-12-07');
  });

  test('formats single dates and date ranges cleanly', () => {
    expect(formatDateDisplay('2026-12-06')).toBe('6 Dec 2026');
    expect(formatDateRangeLabel('day1', '2026-12-06', '2026-12-06')).toBe('6 Dec 2026');
    expect(formatDateRangeLabel('year1', '2025-12-08', '2026-12-06')).toBe(
      '8 Dec 2025 – 6 Dec 2026',
    );
    expect(formatDateRangeLabel('days7', '2026-12-06', '2026-12-06')).toBe('6 Dec 2026');
  });
});

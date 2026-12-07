import { describe, expect, test } from 'vitest';

import type { PersonalRecordRow } from '../../../ipc/bindings/PersonalRecordRow';
import type { PersonalRecordsResponse } from '../../../ipc/bindings/PersonalRecordsResponse';
import type { PersonalRecordTabCounts } from '../../../ipc/bindings/PersonalRecordTabCounts';
import {
  CATEGORY_FILTER_ACHIEVED,
  CATEGORY_FILTER_ALL,
  RECORD_PERIODS,
  RECORD_TABS,
  activityLabel,
  buildCategoryFilterOptions,
  filterRecords,
  formatRecordDate,
  formatRecordPaceOrSpeed,
  formatRecordValue,
  paceColumnHeader,
  tabCount,
  todayLocalDate,
  visibleRecordTabs,
} from './format';

function makeRow(overrides: Partial<PersonalRecordRow> = {}): PersonalRecordRow {
  return {
    category: '5k',
    label: '5K',
    value: 1535,
    unit: 'duration',
    paceSpeedMps: 5000 / 1535,
    activityId: 42,
    activitySport: 'running',
    localDate: '2025-11-18',
    ...overrides,
  };
}

describe('RECORD_TABS and RECORD_PERIODS', () => {
  test('lists sport tabs in canonical order including Yoga', () => {
    expect(RECORD_TABS.map((tab) => [tab.id, tab.label])).toEqual([
      ['steps', 'Steps'],
      ['running', 'Running'],
      ['cycling', 'Cycling'],
      ['pool_swimming', 'Pool Swimming'],
      ['strength', 'Strength'],
      ['yoga', 'Yoga'],
    ]);
  });

  test('lists time periods from 12 Weeks to All Time', () => {
    expect(RECORD_PERIODS.map((p) => [p.id, p.label])).toEqual([
      ['weeks12', '12 Weeks'],
      ['months6', '6 Months'],
      ['year1', '1 Year'],
      ['all_time', 'All Time'],
    ]);
  });
});

describe('todayLocalDate', () => {
  test('formats a local calendar date as YYYY-MM-DD', () => {
    expect(todayLocalDate(new Date(2026, 0, 5, 23, 55))).toBe('2026-01-05');
    expect(todayLocalDate(new Date(2025, 10, 18, 0, 1))).toBe('2025-11-18');
  });
});

describe('tabCount and visibleRecordTabs', () => {
  const counts: PersonalRecordTabCounts = {
    steps: 4,
    running: 5,
    cycling: 2,
    poolSwimming: 3,
    strength: 1,
    yoga: 4,
  };
  const response: Pick<PersonalRecordsResponse, 'tabCounts' | 'extraTabs'> = {
    tabCounts: counts,
    extraTabs: [
      { sport: 'hiking', achievedCount: 5 },
      { sport: 'walking', achievedCount: 3 },
    ],
  };

  test('maps every built-in and dynamic sport group to its count field', () => {
    expect(tabCount(response, 'steps')).toBe(4);
    expect(tabCount(response, 'running')).toBe(5);
    expect(tabCount(response, 'cycling')).toBe(2);
    expect(tabCount(response, 'pool_swimming')).toBe(3);
    expect(tabCount(response, 'strength')).toBe(1);
    expect(tabCount(response, 'yoga')).toBe(4);
    expect(tabCount(response, 'hiking')).toBe(5);
    expect(tabCount(response, 'walking')).toBe(3);
    expect(tabCount(response, 'rowing')).toBe(0);
  });

  test('includes auto-discovered dynamic sports in visible tabs', () => {
    const tabs = visibleRecordTabs(response);
    expect(tabs.map((tab) => [tab.id, tab.label, tab.color])).toContainEqual([
      'hiking',
      'Hiking',
      'teal',
    ]);
    expect(tabs.map((tab) => [tab.id, tab.label, tab.color])).toContainEqual([
      'walking',
      'Walking',
      'green',
    ]);
  });

  test('returns 0 when counts are not loaded yet', () => {
    expect(tabCount(undefined, 'running')).toBe(0);
  });
});

describe('formatRecordValue', () => {
  test('returns empty string for unachieved rows', () => {
    expect(formatRecordValue(makeRow({ value: null }))).toBe('');
  });

  test('formats duration in m:ss and h:mm:ss', () => {
    expect(formatRecordValue(makeRow({ value: 290, unit: 'duration' }))).toBe('4:50');
    expect(formatRecordValue(makeRow({ value: 481, unit: 'duration' }))).toBe('8:01');
    expect(formatRecordValue(makeRow({ value: 1535, unit: 'duration' }))).toBe('25:35');
    expect(formatRecordValue(makeRow({ value: 3250, unit: 'duration' }))).toBe('54:10');
    expect(formatRecordValue(makeRow({ value: 3665, unit: 'duration' }))).toBe('1:01:05');
  });

  test('formats distance_km with two decimals in km', () => {
    expect(
      formatRecordValue(makeRow({ category: 'longest_run', value: 10_020, unit: 'distance_km' })),
    ).toBe('10.02 km');
    expect(
      formatRecordValue(makeRow({ category: 'longest_ride', value: 120_500, unit: 'distance_km' })),
    ).toBe('120.50 km');
  });

  test('formats distance_m and elevation_m in whole metres with separators', () => {
    expect(
      formatRecordValue(makeRow({ category: 'longest_swim', value: 1500, unit: 'distance_m' })),
    ).toBe('1,500 m');
    expect(
      formatRecordValue(makeRow({ category: 'biggest_climb', value: 1240, unit: 'elevation_m' })),
    ).toBe('1,240 m');
  });

  test('formats calories, days and monthly session counts for Yoga records', () => {
    expect(
      formatRecordValue(makeRow({ category: 'most_calories', value: 310, unit: 'calories' })),
    ).toBe('310 kcal');
    expect(formatRecordValue(makeRow({ category: 'longest_streak', value: 7, unit: 'days' }))).toBe(
      '7 days',
    );
    expect(
      formatRecordValue(makeRow({ category: 'most_sessions_month', value: 18, unit: 'sessions' })),
    ).toBe('18 sessions');
    expect(
      formatRecordValue(makeRow({ category: 'most_sessions_month', value: 1, unit: 'sessions' })),
    ).toBe('1 session');
  });

  test('formats steps and step streaks distinctly', () => {
    expect(
      formatRecordValue(makeRow({ category: 'most_steps_day', value: 18_450, unit: 'steps' })),
    ).toBe('18,450 steps');
    expect(
      formatRecordValue(makeRow({ category: 'most_steps_day', value: 1, unit: 'steps' })),
    ).toBe('1 step');
    expect(
      formatRecordValue(makeRow({ category: 'longest_streak', value: 14, unit: 'steps' })),
    ).toBe('14 days');
    expect(
      formatRecordValue(makeRow({ category: 'longest_streak', value: 1, unit: 'steps' })),
    ).toBe('1 day');
  });
});

describe('paceColumnHeader and formatRecordPaceOrSpeed', () => {
  test('chooses Pace, Speed or omitted column by sport group', () => {
    expect(paceColumnHeader('running')).toBe('Pace');
    expect(paceColumnHeader('pool_swimming')).toBe('Pace');
    expect(paceColumnHeader('cycling')).toBe('Speed');
    expect(paceColumnHeader('steps')).toBeNull();
    expect(paceColumnHeader('strength')).toBeNull();
  });

  test('formats running pace, swim pace and cycling speed', () => {
    expect(formatRecordPaceOrSpeed('running', 1000 / 290)).toBe('4:50 /km');
    expect(formatRecordPaceOrSpeed('pool_swimming', 100 / 115)).toBe('1:55 /100 m');
    expect(formatRecordPaceOrSpeed('cycling', 31.2 / 3.6)).toBe('31.2 km/h');
  });

  test('returns empty string for missing, non-positive or below-threshold values', () => {
    expect(formatRecordPaceOrSpeed('running', null)).toBe('');
    expect(formatRecordPaceOrSpeed('running', 0)).toBe('');
    expect(formatRecordPaceOrSpeed('running', 0.4)).toBe('');
    expect(formatRecordPaceOrSpeed('cycling', 0)).toBe('');
    expect(formatRecordPaceOrSpeed('steps', 3)).toBe('');
    expect(formatRecordPaceOrSpeed('strength', 3)).toBe('');
  });
});

describe('formatRecordDate', () => {
  test('formats YYYY-MM-DD as local British date without timezone drift', () => {
    expect(formatRecordDate('2025-11-18')).toBe('18 Nov 2025');
    expect(formatRecordDate('2026-02-01')).toBe('1 Feb 2026');
  });

  test('returns empty string for null or empty input', () => {
    expect(formatRecordDate(null)).toBe('');
    expect(formatRecordDate('')).toBe('');
  });

  test('returns unrecognised non-ISO strings as-is', () => {
    expect(formatRecordDate('2025-13-40')).toBe('2025-13-40');
    expect(formatRecordDate('not-a-date')).toBe('not-a-date');
  });
});

describe('category filtering', () => {
  const rows: PersonalRecordRow[] = [
    makeRow({ category: '1k', label: '1 km', value: 290 }),
    makeRow({
      category: 'marathon',
      label: 'Marathon',
      value: null,
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: null,
    }),
  ];

  test('builds options with All Categories, Achieved only, and each canonical category', () => {
    expect(buildCategoryFilterOptions(rows)).toEqual([
      { value: CATEGORY_FILTER_ALL, label: 'All Categories' },
      { value: CATEGORY_FILTER_ACHIEVED, label: 'Achieved only' },
      { value: '1k', label: '1 km' },
      { value: 'marathon', label: 'Marathon' },
    ]);
  });

  test('filters rows by all, achieved, or specific category', () => {
    expect(filterRecords(rows, CATEGORY_FILTER_ALL)).toHaveLength(2);
    expect(filterRecords(rows, CATEGORY_FILTER_ACHIEVED).map((r) => r.category)).toEqual(['1k']);
    expect(filterRecords(rows, 'marathon').map((r) => r.category)).toEqual(['marathon']);
  });
});

describe('activityLabel', () => {
  test('formats sport names for linked activities and Daily total for achieved step rows', () => {
    expect(activityLabel(makeRow({ activityId: 7, activitySport: 'running' }), 'running')).toBe(
      'Running',
    );
    expect(
      activityLabel(makeRow({ activityId: 8, activitySport: 'lap_swimming' }), 'pool_swimming'),
    ).toBe('Lap swimming');
    expect(
      activityLabel(
        makeRow({ activityId: null, activitySport: null, value: 18_450, unit: 'steps' }),
        'steps',
      ),
    ).toBe('Daily total');
    expect(
      activityLabel(
        makeRow({ activityId: null, activitySport: null, value: null, unit: 'steps' }),
        'steps',
      ),
    ).toBe('');
  });
});

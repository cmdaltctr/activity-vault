import { env } from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { CalendarYearDay } from '../../../ipc/bindings/CalendarYearDay';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import { DASH } from '../../../shared/lib/units';
import { activityDurationSeconds } from './chips';
import {
  availableSportsForMonth,
  buildMonthGrid,
  buildWeekDays,
  buildYearGrid,
  formatCalendarDuration,
  formatCalories,
  summariseActivities,
  summariseMonthTotals,
  upcomingScheduledItems,
} from './grid';

function makeActivity(overrides: Partial<CalendarActivityRow> = {}): CalendarActivityRow {
  return {
    id: 1,
    localDate: '2026-12-07',
    startTimeUtc: 1_796_630_400,
    utcOffsetS: 0,
    sport: 'running',
    subSport: null,
    distance: 10_000,
    movingTime: 3000,
    elapsedTime: 3120,
    calories: 620,
    multisport: null,
    ...overrides,
  };
}

function makeTemplate(overrides: Partial<SavedWorkoutTemplate> = {}): SavedWorkoutTemplate {
  return {
    id: 'tpl-1',
    name: 'Tempo 5k',
    sport: 'running',
    notes: '',
    blocks: [],
    serialNumber: 101,
    timeCreated: 1_165_000_000,
    updatedAt: 1_796_600_000,
    ...overrides,
  };
}

const EMPTY_CALENDAR: TrainingCalendar = { version: 1, templates: [], entries: [] };

describe('activityDurationSeconds', () => {
  test('prefers movingTime, falls back to elapsedTime, then 0', () => {
    expect(activityDurationSeconds(makeActivity({ movingTime: 1800, elapsedTime: 2000 }))).toBe(
      1800,
    );
    expect(activityDurationSeconds(makeActivity({ movingTime: null, elapsedTime: 2000 }))).toBe(
      2000,
    );
    expect(activityDurationSeconds(makeActivity({ movingTime: null, elapsedTime: null }))).toBe(0);
    expect(activityDurationSeconds(makeActivity({ movingTime: 0, elapsedTime: 2000 }))).toBe(0);
  });
});

describe('summariseActivities', () => {
  test('returns zero summary with hasCalories false when empty', () => {
    expect(summariseActivities([])).toEqual({
      activities: 0,
      distanceM: 0,
      durationS: 0,
      calories: 0,
      hasCalories: false,
    });
  });

  test('sums counts, distance, duration fallback, and tracks hasCalories', () => {
    const rows = [
      makeActivity({ id: 1, distance: 5000, movingTime: 1500, elapsedTime: 1600, calories: 320 }),
      makeActivity({ id: 2, distance: null, movingTime: null, elapsedTime: 1800, calories: null }),
      makeActivity({ id: 3, distance: 12_500, movingTime: 2400, elapsedTime: 2500, calories: 480 }),
    ];
    expect(summariseActivities(rows)).toEqual({
      activities: 3,
      distanceM: 17_500,
      durationS: 5700,
      calories: 800,
      hasCalories: true,
    });
  });

  test('keeps hasCalories false when every activity has null calories', () => {
    const rows = [makeActivity({ id: 1, calories: null }), makeActivity({ id: 2, calories: null })];
    expect(summariseActivities(rows).hasCalories).toBe(false);
  });

  test('sets hasCalories true when a recorded calorie value is explicitly 0', () => {
    const rows = [makeActivity({ id: 1, calories: 0 })];
    expect(summariseActivities(rows).hasCalories).toBe(true);
    expect(summariseActivities(rows).calories).toBe(0);
  });
});

describe('availableSportsForMonth and summariseMonthTotals', () => {
  const rows: CalendarActivityRow[] = [
    // Spillover days outside December 2026 must be ignored by month helpers.
    makeActivity({
      id: 1,
      localDate: '2026-11-30',
      sport: 'swimming',
      distance: 2000,
      calories: 250,
    }),
    makeActivity({ id: 2, localDate: '2027-01-01', sport: 'yoga', distance: null, calories: 120 }),
    // December 2026 activities: 2 running, 1 cycling, 1 walking, 1 generic ("Other"), 1 hiking ("Hiking").
    makeActivity({
      id: 3,
      localDate: '2026-12-01',
      sport: 'running',
      distance: 8000,
      movingTime: 2400,
      calories: 500,
    }),
    makeActivity({
      id: 4,
      localDate: '2026-12-05',
      sport: 'walking',
      distance: 4000,
      movingTime: 3000,
      calories: 200,
    }),
    makeActivity({
      id: 5,
      localDate: '2026-12-10',
      sport: 'running',
      distance: 10_000,
      movingTime: 3000,
      calories: 600,
    }),
    makeActivity({
      id: 6,
      localDate: '2026-12-12',
      sport: 'generic',
      distance: null,
      movingTime: 1800,
      calories: null,
    }),
    makeActivity({
      id: 7,
      localDate: '2026-12-20',
      sport: 'hiking',
      distance: 6000,
      movingTime: 4800,
      calories: 450,
    }),
    makeActivity({
      id: 8,
      localDate: '2026-12-31',
      sport: 'cycling',
      distance: 25_000,
      movingTime: 3600,
      calories: 700,
    }),
  ];

  test('availableSportsForMonth excludes spillover days and sorts by count desc then display name asc', () => {
    expect(availableSportsForMonth(rows, 2026, 12)).toEqual([
      'running', // count 2
      'cycling', // count 1 ("Cycling")
      'hiking', // count 1 ("Hiking")
      'generic', // count 1 ("Other")
      'walking', // count 1 ("Walking")
    ]);
  });

  test('summariseMonthTotals counts only activities inside the target month', () => {
    expect(summariseMonthTotals(rows, 2026, 12, null)).toEqual({
      activities: 6,
      distanceM: 53_000,
      durationS: 18_600,
      calories: 2450,
      hasCalories: true,
    });
  });

  test('summariseMonthTotals filters by sport key when provided', () => {
    expect(summariseMonthTotals(rows, 2026, 12, 'running')).toEqual({
      activities: 2,
      distanceM: 18_000,
      durationS: 5400,
      calories: 1100,
      hasCalories: true,
    });
    expect(summariseMonthTotals(rows, 2026, 12, 'generic')).toEqual({
      activities: 1,
      distanceM: 0,
      durationS: 1800,
      calories: 0,
      hasCalories: false,
    });
    // Swimming only happened on spillover day 2026-11-30.
    expect(summariseMonthTotals(rows, 2026, 12, 'swimming').activities).toBe(0);
  });
});

describe('buildMonthGrid', () => {
  test('builds 4, 5, and 6 week rows depending on the month layout', () => {
    // Feb 2021: Mon 1 .. Sun 28 -> 4 rows.
    const feb2021 = buildMonthGrid(2021, 2, '2021-02-10', [], EMPTY_CALENDAR);
    expect(feb2021).toHaveLength(4);
    expect(feb2021[0]?.days[0]?.date).toBe('2021-02-01');
    expect(feb2021[3]?.days[6]?.date).toBe('2021-02-28');

    // Dec 2026: Tue 1 .. Thu 31 -> 5 rows (2026-11-30 .. 2027-01-03).
    const dec2026 = buildMonthGrid(2026, 12, '2026-12-07', [], EMPTY_CALENDAR);
    expect(dec2026).toHaveLength(5);
    expect(dec2026[0]?.weekStart).toBe('2026-11-30');
    expect(dec2026[0]?.days[0]?.inCurrentMonth).toBe(false);
    expect(dec2026[0]?.days[1]?.date).toBe('2026-12-01');
    expect(dec2026[0]?.days[1]?.inCurrentMonth).toBe(true);
    expect(dec2026[4]?.days[6]?.date).toBe('2027-01-03');
    expect(dec2026[4]?.days[6]?.inCurrentMonth).toBe(false);

    // Mar 2026: Sun 1 .. Tue 31 -> 6 rows (2026-02-23 .. 2026-04-05).
    const mar2026 = buildMonthGrid(2026, 3, '2026-03-15', [], EMPTY_CALENDAR);
    expect(mar2026).toHaveLength(6);
    expect(mar2026.every((row) => row.days.length === 7)).toBe(true);
  });

  test('places activities and scheduled workouts on the right cells and computes weekly totals', () => {
    const tempo = makeTemplate({ id: 'tpl-tempo', name: 'Tempo 5k' });
    const easy = makeTemplate({ id: 'tpl-easy', name: 'Easy Jog' });
    const calendar: TrainingCalendar = {
      version: 1,
      templates: [tempo, easy],
      entries: [
        { id: 'e-2', templateId: 'tpl-tempo', date: '2026-12-01' },
        { id: 'e-1', templateId: 'tpl-easy', date: '2026-12-01' },
        { id: 'e-orphan', templateId: 'missing', date: '2026-12-01' },
      ],
    };
    const activities: CalendarActivityRow[] = [
      // Spillover Monday in row 0.
      makeActivity({
        id: 10,
        localDate: '2026-11-30',
        startTimeUtc: 100,
        distance: 3000,
        movingTime: 900,
        calories: 200,
      }),
      // Two activities on Dec 1 passed out of order to verify chronological sorting.
      makeActivity({
        id: 12,
        localDate: '2026-12-01',
        startTimeUtc: 500,
        distance: 5000,
        movingTime: 1500,
        calories: 300,
      }),
      makeActivity({
        id: 11,
        localDate: '2026-12-01',
        startTimeUtc: 200,
        distance: 2000,
        movingTime: 600,
        calories: 150,
      }),
    ];

    const weeks = buildMonthGrid(2026, 12, '2026-12-01', activities, calendar);
    const firstRow = weeks[0];
    expect(firstRow).toBeDefined();
    // Weekly row totals include all 7 displayed days in that week row (including Nov 30 spillover).
    expect(firstRow?.totals).toEqual({
      activities: 3,
      distanceM: 10_000,
      durationS: 3000,
      calories: 650,
      hasCalories: true,
    });

    const dec1 = firstRow?.days[1];
    expect(dec1?.date).toBe('2026-12-01');
    expect(dec1?.dayOfMonth).toBe(1);
    expect(dec1?.isToday).toBe(true);
    expect(dec1?.activities.map((a) => a.openId)).toEqual([11, 12]);
    expect(dec1?.scheduled.map((s) => s.template.name)).toEqual(['Easy Jog', 'Tempo 5k']);
    expect(firstRow?.days[0]?.isToday).toBe(false);
  });
});

describe('buildWeekDays', () => {
  test('builds 7 Mon..Sun days with matching weekly totals and ignores outside dates', () => {
    const template = makeTemplate({ id: 'tpl-1', name: 'Intervals' });
    const calendar: TrainingCalendar = {
      version: 1,
      templates: [template],
      entries: [
        { id: 'e-in', templateId: 'tpl-1', date: '2026-12-06' },
        { id: 'e-out', templateId: 'tpl-1', date: '2026-12-07' },
      ],
    };
    const activities = [
      makeActivity({
        id: 1,
        localDate: '2026-11-30',
        distance: 5000,
        movingTime: 1500,
        calories: 300,
      }),
      makeActivity({
        id: 2,
        localDate: '2026-12-06',
        distance: 10_000,
        movingTime: 3000,
        calories: 600,
      }),
      // Next week Monday should not be included.
      makeActivity({
        id: 3,
        localDate: '2026-12-07',
        distance: 20_000,
        movingTime: 6000,
        calories: 1200,
      }),
    ];

    const week = buildWeekDays('2026-12-06', '2026-12-06', activities, calendar);
    expect(week.days).toHaveLength(7);
    expect(week.days[0]?.date).toBe('2026-11-30');
    expect(week.days[6]?.date).toBe('2026-12-06');
    expect(week.days[6]?.isToday).toBe(true);
    expect(week.days[6]?.scheduled).toHaveLength(1);
    expect(week.days.every((day) => day.inCurrentMonth)).toBe(true);
    expect(week.totals).toEqual({
      activities: 2,
      distanceM: 15_000,
      durationS: 4500,
      calories: 900,
      hasCalories: true,
    });
  });
});

describe('buildYearGrid', () => {
  const template = makeTemplate({ id: 'tpl-1', name: 'Long Run' });
  const calendar: TrainingCalendar = {
    version: 1,
    templates: [template],
    entries: [
      { id: 'e-1', templateId: 'tpl-1', date: '2026-12-01' },
      { id: 'e-2', templateId: 'tpl-1', date: '2026-12-01' },
      { id: 'e-orphan', templateId: 'gone', date: '2026-12-01' },
    ],
  };
  const yearDays: CalendarYearDay[] = [
    { localDate: '2026-11-30', activityCount: 1, sports: ['walking'] },
    { localDate: '2026-12-01', activityCount: 2, sports: ['running', 'yoga'] },
  ];

  test('builds 12 mini-months Jan..Dec with activity counts, sports, and scheduled counts', () => {
    const months = buildYearGrid(2026, '2026-12-01', yearDays, calendar);
    expect(months).toHaveLength(12);
    expect(months[0]?.month).toBe(1);
    expect(months[0]?.name).toBe('January');
    expect(months[11]?.month).toBe(12);
    expect(months[11]?.name).toBe('December');

    const dec1 = months[11]?.weeks[0]?.[1];
    expect(dec1).toEqual({
      date: '2026-12-01',
      dayOfMonth: 1,
      inMonth: true,
      isToday: true,
      activityCount: 2,
      sports: ['running', 'yoga'],
      scheduledCount: 2,
    });
  });

  test('omits indicators and isToday on out-of-month spillover cells', () => {
    const months = buildYearGrid(2026, '2026-12-01', yearDays, calendar);
    const novDec1 = months[10]?.weeks.flat().find((day) => day.date === '2026-12-01');
    expect(novDec1).toEqual({
      date: '2026-12-01',
      dayOfMonth: 1,
      inMonth: false,
      isToday: false,
      activityCount: 0,
      sports: [],
      scheduledCount: 0,
    });

    const decNov30 = months[11]?.weeks[0]?.[0];
    expect(decNov30).toEqual({
      date: '2026-11-30',
      dayOfMonth: 30,
      inMonth: false,
      isToday: false,
      activityCount: 0,
      sports: [],
      scheduledCount: 0,
    });
  });
});

describe('upcomingScheduledItems', () => {
  test('filters entries >= fromDate with existing templates and sorts by date, name, id', () => {
    const beta = makeTemplate({ id: 'tpl-b', name: 'Beta Ride' });
    const alpha = makeTemplate({ id: 'tpl-a', name: 'Alpha Run' });
    const calendar: TrainingCalendar = {
      version: 1,
      templates: [beta, alpha],
      entries: [
        { id: 'e-past', templateId: 'tpl-a', date: '2026-12-06' },
        { id: 'e-later', templateId: 'tpl-a', date: '2026-12-10' },
        { id: 'e-2', templateId: 'tpl-a', date: '2026-12-07' },
        { id: 'e-1', templateId: 'tpl-a', date: '2026-12-07' },
        { id: 'e-beta', templateId: 'tpl-b', date: '2026-12-07' },
        { id: 'e-orphan', templateId: 'missing', date: '2026-12-08' },
      ],
    };

    const items = upcomingScheduledItems(calendar, '2026-12-07');
    expect(items.map((item) => [item.entry.date, item.template.name, item.entry.id])).toEqual([
      ['2026-12-07', 'Alpha Run', 'e-1'],
      ['2026-12-07', 'Alpha Run', 'e-2'],
      ['2026-12-07', 'Beta Ride', 'e-beta'],
      ['2026-12-10', 'Alpha Run', 'e-later'],
    ]);
  });

  test('rejects an invalid fromDate', () => {
    expect(() => upcomingScheduledItems(EMPTY_CALENDAR, '2026-02-30')).toThrow(RangeError);
  });
});

describe('formatCalories and formatCalendarDuration', () => {
  test('formatCalories reuses units.ts formatting and DASH for null', () => {
    expect(formatCalories(null)).toBe(DASH);
    expect(formatCalories(450)).toBe('450 kcal');
    expect(formatCalories(1234)).toBe('1,234 kcal');
  });

  test('formatCalendarDuration returns DASH for missing/zero and h:mm for positive durations', () => {
    expect(formatCalendarDuration(0)).toBe(DASH);
    expect(formatCalendarDuration(-60)).toBe(DASH);
    expect(formatCalendarDuration(Number.NaN)).toBe(DASH);
    expect(formatCalendarDuration(2700)).toBe('0:45');
    expect(formatCalendarDuration(3720)).toBe('1:02');
    expect(formatCalendarDuration(36_000)).toBe('10:00');
  });
});

// A synthetic triathlon file (first leg id 50) that starts late on Sun 13 Dec 2026, local time.
// The run leg starts after local midnight, so it falls on Mon 14 Dec, in the next week row.
const RACE_LEGS: ReadonlyArray<[string, string, number | null, number, number | null]> = [
  // [localDate, sport, distance m, moving s, kcal]
  ['2026-12-13', 'open_water', 1500, 1700, 400],
  ['2026-12-13', 'transition', 150, 90, 20],
  ['2026-12-13', 'cycling', 40_000, 4000, 900],
  ['2026-12-13', 'transition', null, 60, null],
  ['2026-12-14', 'running', 10_000, 2900, 650],
];
const RACE: CalendarActivityRow[] = RACE_LEGS.map(
  ([localDate, sportKey, distance, movingTime, calories], sessionIndex) =>
    makeActivity({
      id: 50 + sessionIndex,
      localDate,
      startTimeUtc: 1_797_200_000 + sessionIndex * 3000,
      sport: sportKey,
      distance,
      movingTime,
      elapsedTime: movingTime + 100,
      calories,
      multisport: { kind: 'triathlon', firstLegId: 50, legCount: 5, sessionIndex },
    }),
);
const RIDE = makeActivity({ id: 60, localDate: '2026-12-02', sport: 'cycling', distance: 30_000 });

describe('multisport activities in calendar totals', () => {
  test('summariseActivities counts each leg and leaves out transitions', () => {
    expect(summariseActivities(RACE)).toEqual({
      activities: 3,
      distanceM: 51_500,
      durationS: 8600,
      calories: 1950,
      hasCalories: true,
    });
  });

  test('the month sport filter never offers Transition', () => {
    expect(availableSportsForMonth(RACE, 2026, 12)).toEqual(['cycling', 'open_water', 'running']);
  });

  test('the month totals filtered to Cycling show only the bike leg', () => {
    expect(summariseMonthTotals(RACE, 2026, 12, 'cycling')).toEqual({
      activities: 1,
      distanceM: 40_000,
      durationS: 4000,
      calories: 900,
      hasCalories: true,
    });
    expect(summariseMonthTotals([...RACE, RIDE], 2026, 12, 'transition').activities).toBe(0);
  });
});

describe('multisport chips on the calendar grid, in every time zone', () => {
  const saved = env.TZ;
  afterEach(() => {
    if (saved === undefined) delete env.TZ;
    else env.TZ = saved;
  });

  test.each(['Europe/London', 'America/Los_Angeles'])(
    'shows one chip on the first leg date and counts each leg in its own week under TZ=%s',
    (tz) => {
      env.TZ = tz;
      const weeks = buildMonthGrid(2026, 12, '2026-12-07', RACE, EMPTY_CALENDAR);
      const chipsByDate = weeks
        .flatMap((week) => week.days)
        .filter((day) => day.activities.length > 0)
        .map((day) => [day.date, day.activities.map((chip) => [chip.openId, chip.name])]);
      expect(chipsByDate).toEqual([['2026-12-13', [[50, 'Triathlon']]]]);
      expect(weeks[1]?.totals).toMatchObject({ activities: 2, distanceM: 41_500, durationS: 5700 });
      expect(weeks[2]?.totals).toMatchObject({ activities: 1, distanceM: 10_000, durationS: 2900 });
    },
  );
});

/**
 * The rows the calendar command returns for a range: every row dated in it, plus every other
 * leg of a multisport file with a leg in it, by start time (add-multisport-activities D9).
 */
function loaded(
  rows: readonly CalendarActivityRow[],
  startDate: string,
  endDate: string,
): CalendarActivityRow[] {
  const inRange = (row: CalendarActivityRow) =>
    row.localDate >= startDate && row.localDate <= endDate;
  const files = new Set(rows.filter(inRange).map((row) => row.multisport?.firstLegId));
  return rows
    .filter(
      (row) => inRange(row) || (row.multisport !== null && files.has(row.multisport.firstLegId)),
    )
    .sort((a, b) => a.startTimeUtc - b.startTimeUtc);
}

/** RACE moved two weeks on: it starts on Sun 27 Dec 2026 and its run falls on Mon 28 Dec. */
const LATE_RACE: CalendarActivityRow[] = RACE.map((row) => ({
  ...row,
  localDate: row.localDate === '2026-12-13' ? '2026-12-27' : '2026-12-28',
}));
/** A single-session ride on the Sunday the race starts. */
const SUNDAY_RIDE = makeActivity({ id: 61, localDate: '2026-12-13', sport: 'cycling' });

describe('a multisport activity that crosses the edge of the loaded range', () => {
  test('the week it starts in shows one whole chip and counts only its own legs', () => {
    const rows = loaded(RACE, '2026-12-07', '2026-12-13');
    expect(rows).toHaveLength(5);
    const week = buildWeekDays('2026-12-13', '2026-12-13', rows, EMPTY_CALENDAR);
    expect(week.days.flatMap((day) => day.activities)).toMatchObject([
      { openId: 50, name: 'Triathlon', localDate: '2026-12-13', distance: 51_650, durationS: 9250 },
    ]);
    expect(week.totals).toMatchObject({ activities: 2, distanceM: 41_500, durationS: 5700 });
  });

  test('the next week shows no chip and counts only the legs dated in it', () => {
    // The ride is outside the range too: rows dated outside it are never drawn or counted.
    const rows = [...loaded(RACE, '2026-12-14', '2026-12-20'), SUNDAY_RIDE];
    const week = buildWeekDays('2026-12-14', '2026-12-14', rows, EMPTY_CALENDAR);
    expect(week.days.flatMap((day) => day.activities)).toEqual([]);
    expect(week.totals).toMatchObject({ activities: 1, distanceM: 10_000, durationS: 2900 });
  });

  test('a month that holds only the later legs shows no chip and leaves them out of its totals', () => {
    // January 2027's grid starts on Mon 28 Dec 2026, so it holds only the run.
    const rows = loaded(LATE_RACE, '2026-12-28', '2027-02-07');
    expect(rows).toHaveLength(5);
    const weeks = buildMonthGrid(2027, 1, '2027-01-04', rows, EMPTY_CALENDAR);
    expect(weeks.flatMap((week) => week.days).flatMap((day) => day.activities)).toEqual([]);
    expect(weeks[0]?.totals).toMatchObject({ activities: 1, distanceM: 10_000 });
    expect(summariseMonthTotals(rows, 2027, 1, null).activities).toBe(0);
    expect(availableSportsForMonth(rows, 2027, 1)).toEqual([]);
  });
});

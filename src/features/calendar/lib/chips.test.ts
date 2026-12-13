import { env } from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { MultisportKind } from '../../../ipc/bindings/MultisportKind';
import { DASH } from '../../../shared/lib/units';
import { buildActivityChips, chipDistanceText } from './chips';

function makeRow(overrides: Partial<CalendarActivityRow> = {}): CalendarActivityRow {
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

/** One leg of a multisport file whose first leg has id `firstLegId`. */
function makeLeg(
  firstLegId: number,
  sessionIndex: number,
  overrides: Partial<CalendarActivityRow> = {},
  kind: MultisportKind = 'triathlon',
): CalendarActivityRow {
  return makeRow({
    id: firstLegId + sessionIndex,
    multisport: { kind, firstLegId, legCount: 5, sessionIndex },
    ...overrides,
  });
}

// A synthetic triathlon starting at 21:00 local (UTC+1) on Sun 13 Dec 2026: the run leg starts
// after local midnight, so it falls on Mon 14 Dec.
const RACE_START = Date.UTC(2026, 11, 13, 20, 0) / 1000;
const TRIATHLON: CalendarActivityRow[] = [
  makeLeg(100, 0, {
    localDate: '2026-12-13',
    startTimeUtc: RACE_START,
    utcOffsetS: 3600,
    sport: 'open_water',
    distance: 1500,
    movingTime: 1700,
    elapsedTime: 1800,
    calories: 400,
  }),
  makeLeg(100, 1, {
    localDate: '2026-12-13',
    startTimeUtc: RACE_START + 1800,
    utcOffsetS: 3600,
    sport: 'transition',
    distance: 200,
    movingTime: 100,
    elapsedTime: 180,
    calories: null,
  }),
  makeLeg(100, 2, {
    localDate: '2026-12-13',
    startTimeUtc: RACE_START + 1980,
    utcOffsetS: 3600,
    sport: 'cycling',
    distance: 40_000,
    movingTime: 4000,
    elapsedTime: 4200,
    calories: 900,
  }),
  makeLeg(100, 3, {
    localDate: '2026-12-13',
    startTimeUtc: RACE_START + 6180,
    utcOffsetS: 3600,
    sport: 'transition',
    distance: null,
    movingTime: 60,
    elapsedTime: 120,
    calories: 10,
  }),
  makeLeg(100, 4, {
    localDate: '2026-12-14',
    startTimeUtc: RACE_START + 6300,
    utcOffsetS: 3600,
    sport: 'running',
    distance: 10_000,
    movingTime: 2900,
    elapsedTime: 3000,
    calories: 650,
  }),
];

describe('buildActivityChips', () => {
  test('gives a single-session activity its own chip, as before', () => {
    const chips = buildActivityChips([
      makeRow({ id: 7, sport: 'cycling', distance: 25_000, movingTime: 3600, elapsedTime: 3700 }),
    ]);
    expect(chips).toEqual([
      {
        openId: 7,
        name: 'Cycling',
        sport: 'cycling',
        multisport: null,
        localDate: '2026-12-07',
        startTimeUtc: 1_796_630_400,
        utcOffsetS: 0,
        distance: 25_000,
        durationS: 3600,
        calories: 620,
      },
    ]);
  });

  test('a single-session chip falls back to elapsed time when moving time is missing', () => {
    const [chip] = buildActivityChips([makeRow({ movingTime: null, elapsedTime: 2000 })]);
    expect(chip?.durationS).toBe(2000);
  });

  test('joins the legs of one file into one chip named by kind, opening the first leg', () => {
    const chips = buildActivityChips(TRIATHLON);
    expect(chips).toEqual([
      {
        openId: 100,
        name: 'Triathlon',
        sport: 'multisport',
        multisport: 'triathlon',
        localDate: '2026-12-13',
        startTimeUtc: RACE_START,
        utcOffsetS: 3600,
        // Every leg present, transitions included.
        distance: 51_700,
        // Whole elapsed time, transitions included (not moving time).
        durationS: 9300,
        calories: 1960,
      },
    ]);
  });

  test('builds one whole chip on leg 0, whatever order the legs come in', () => {
    // The calendar command sends every leg of a file that has a leg in the range (D9), so a
    // range that holds only the run still gets the swim, T1, bike and T2 rows.
    const shuffled = [4, 2, 0, 3, 1].map((index) => TRIATHLON[index]);
    const chips = buildActivityChips(shuffled.filter((row) => row !== undefined));
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({
      openId: 100,
      localDate: '2026-12-13',
      startTimeUtc: RACE_START,
      utcOffsetS: 3600,
      distance: 51_700,
      durationS: 9300,
      calories: 1960,
    });
  });

  test('without leg 0, puts the chip on the earliest leg present', () => {
    const present = [TRIATHLON[4], TRIATHLON[2], TRIATHLON[3]].filter((row) => row !== undefined);
    const chips = buildActivityChips(present);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({
      openId: 100,
      localDate: '2026-12-13',
      startTimeUtc: RACE_START + 1980,
      distance: 50_000,
      durationS: 7320,
      calories: 1560,
    });
  });

  test('a lone leg in range still opens the first leg', () => {
    const run = TRIATHLON[4];
    expect(run).toBeDefined();
    const chips = buildActivityChips(run === undefined ? [] : [run]);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ openId: 100, name: 'Triathlon', localDate: '2026-12-14' });
  });

  test('sums no distance and no calories as missing, and falls back per leg to moving time', () => {
    const chips = buildActivityChips([
      makeLeg(
        200,
        0,
        { distance: null, calories: null, elapsedTime: 600, movingTime: 500 },
        'multisport',
      ),
      makeLeg(
        200,
        1,
        { distance: null, calories: null, elapsedTime: null, movingTime: 400 },
        'multisport',
      ),
      makeLeg(
        200,
        2,
        { distance: null, calories: null, elapsedTime: null, movingTime: null },
        'multisport',
      ),
    ]);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({
      name: 'Multisport',
      distance: null,
      calories: null,
      durationS: 1000,
    });
  });

  test('keeps two files on the same day apart and sorts all chips by start time', () => {
    const chips = buildActivityChips([
      makeLeg(300, 1, { startTimeUtc: 5000, sport: 'cycling' }, 'duathlon'),
      makeRow({ id: 9, startTimeUtc: 3000 }),
      makeLeg(400, 0, { startTimeUtc: 1000 }),
      makeLeg(300, 0, { startTimeUtc: 4000 }, 'duathlon'),
      makeLeg(400, 1, { startTimeUtc: 2000, sport: 'cycling' }),
      makeRow({ id: 8, startTimeUtc: 3000 }),
    ]);
    expect(chips.map((chip) => [chip.openId, chip.name])).toEqual([
      [400, 'Triathlon'],
      [8, 'Running'],
      [9, 'Running'],
      [300, 'Duathlon'],
    ]);
  });
});

describe('chipDistanceText', () => {
  test('shows kilometres, pool metres for a pool swim, and nothing for a single chip without distance', () => {
    const [run, pool, yoga] = buildActivityChips([
      makeRow({ id: 1, startTimeUtc: 1, distance: 10_000 }),
      makeRow({ id: 2, startTimeUtc: 2, sport: 'lap_swimming', distance: 630 }),
      makeRow({ id: 3, startTimeUtc: 3, sport: 'yoga', distance: 0 }),
    ]);
    expect(run === undefined ? undefined : chipDistanceText(run)).toBe('10.0 km');
    expect(pool === undefined ? undefined : chipDistanceText(pool)).toBe('630 m');
    expect(yoga === undefined ? undefined : chipDistanceText(yoga)).toBeNull();
  });

  test('shows a multisport chip in kilometres, and a dash when no leg has a distance', () => {
    const [race] = buildActivityChips(TRIATHLON);
    expect(race === undefined ? undefined : chipDistanceText(race)).toBe('51.7 km');
    const [noDistance] = buildActivityChips([
      makeLeg(500, 0, { distance: null }),
      makeLeg(500, 1, { distance: null }),
    ]);
    expect(noDistance === undefined ? undefined : chipDistanceText(noDistance)).toBe(DASH);
  });
});

describe('chip dates are the same in every time zone', () => {
  const saved = env.TZ;
  afterEach(() => {
    if (saved === undefined) delete env.TZ;
    else env.TZ = saved;
  });

  test.each(['Europe/London', 'America/Los_Angeles'])(
    'puts a race that crosses local midnight on the first leg date under TZ=%s',
    (tz) => {
      env.TZ = tz;
      expect(buildActivityChips(TRIATHLON).map((chip) => chip.localDate)).toEqual(['2026-12-13']);
    },
  );
});

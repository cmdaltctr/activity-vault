import { describe, expect, test } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { DASH } from '../../../shared/lib/units';
import { groupRows } from './group-rows';
import { badgeVariant, toListRow, toListRows } from './rows';

// Synthetic values. 1 Feb 2019 06:05 UTC, recorded one hour ahead of UTC.
const RIDE: ActivityRow = {
  id: 7,
  startTimeUtc: 1549001100,
  utcOffsetS: 3600,
  sport: 'cycling',
  subSport: null,
  distance: 12345,
  movingTime: 3720,
  elapsedTime: 4000,
  avgHeartRate: 141.6,
  ascent: 120,
  multisport: null,
};

describe('toListRow (spec activity-list)', () => {
  test('date and start time are local, from the watch offset', () => {
    const row = toListRow(RIDE);
    expect(row.date).toBe('1 Feb 2019');
    expect(row.time).toBe('07:05');
  });

  test('distance in km with one decimal ("Distance format")', () => {
    expect(toListRow(RIDE).distance).toBe('12.3 km');
  });

  test('duration is the moving time as h:mm, the value the totals add up', () => {
    expect(toListRow(RIDE).duration).toBe('1:02');
  });

  test('sport name and badge colour come from the one sport map', () => {
    expect(toListRow(RIDE).sport).toEqual({ name: 'Cycling', badge: 'blue' });
  });

  test('heart rate in whole bpm', () => {
    expect(toListRow(RIDE).heartRate).toBe('142 bpm');
  });

  test('no heart rate shows a dash, not zero ("Missing values")', () => {
    expect(toListRow({ ...RIDE, avgHeartRate: null }).heartRate).toBe(DASH);
  });

  test('a yoga session of 0 m shows a dash for distance ("Activity without distance")', () => {
    const yoga = toListRow({ ...RIDE, sport: 'yoga', distance: 0 });
    expect(yoga.distance).toBe(DASH);
    expect(yoga.sport.name).toBe('Yoga');
  });

  test('no moving time shows a dash', () => {
    expect(toListRow({ ...RIDE, movingTime: null }).duration).toBe(DASH);
  });
});

describe('badgeVariant (spec appearance, "One colour per sport")', () => {
  test.each(['blue', 'cyan', 'green', 'orange', 'pink', 'purple', 'red', 'teal', 'yellow'])(
    '%s is its own Badge variant',
    (colour) => {
      expect(badgeVariant(colour)).toBe(colour);
    },
  );

  test.each(['brown', 'indigo', 'neutral'])('%s has no Badge variant, so it is neutral', (c) => {
    expect(badgeVariant(c)).toBe('neutral');
  });
});

test('every sport family gets a real Badge variant, never the neutral fallback', () => {
  for (const key of [
    'walking',
    'running',
    'cycling',
    'lap_swimming',
    'yoga',
    'kayaking',
    'alpine_skiing',
  ]) {
    const row = toListRow({ ...RIDE, sport: key });
    expect(row.sport.badge, key).not.toBe('neutral');
  }
});

describe('toListRows (add-multisport-activities D9, task 7.8)', () => {
  const ref = (sessionIndex: number) => ({
    kind: 'triathlon' as const,
    firstLegId: 20,
    legCount: 5,
    sessionIndex,
  });
  // Synthetic triathlon starting 1 Feb 2019 07:05 local, newest leg first.
  const LEGS: ActivityRow[] = [
    {
      ...RIDE,
      id: 24,
      sport: 'running',
      distance: 10_000,
      movingTime: 2700,
      elapsedTime: 2700,
      avgHeartRate: 160,
      multisport: ref(4),
    },
    {
      ...RIDE,
      id: 23,
      sport: 'transition',
      distance: null,
      movingTime: 60,
      elapsedTime: 60,
      avgHeartRate: null,
      multisport: ref(3),
    },
    {
      ...RIDE,
      id: 22,
      sport: 'cycling',
      distance: 40_000,
      movingTime: 4200,
      elapsedTime: 4200,
      avgHeartRate: 150,
      multisport: ref(2),
    },
    {
      ...RIDE,
      id: 21,
      sport: 'transition',
      distance: null,
      movingTime: 120,
      elapsedTime: 120,
      avgHeartRate: null,
      multisport: ref(1),
    },
    {
      ...RIDE,
      id: 20,
      sport: 'open_water',
      distance: 1500,
      movingTime: 1800,
      elapsedTime: 1800,
      avgHeartRate: 130,
      multisport: ref(0),
    },
  ];

  test('an activity row opens its own id and has no kind badge', () => {
    const [row] = toListRows(groupRows([RIDE]));
    expect(row).toMatchObject({ key: 'a7', id: 7, multisport: null });
    expect(row?.children).toBeUndefined();
  });

  test('a group row is named by kind, with summed values and no page of its own', () => {
    const [row] = toListRows(groupRows(LEGS));
    expect(row).toMatchObject({
      key: 'g20',
      id: null,
      date: '1 Feb 2019',
      time: '07:05',
      sport: { name: 'Triathlon', badge: 'neutral' },
      distance: '51.5 km',
      duration: '2:28',
      heartRate: '149 bpm',
      multisport: null,
    });
  });

  test('a group row holds its legs in leg order, each opening its own page', () => {
    const [row] = toListRows(groupRows(LEGS));
    expect(row?.children?.map((leg) => [leg.id, leg.sport.name, leg.distance])).toEqual([
      [20, 'Open water swimming', '1.5 km'],
      [21, 'Transition', DASH],
      [22, 'Cycling', '40.0 km'],
      [23, 'Transition', DASH],
      [24, 'Running', '10.0 km'],
    ]);
    expect(row?.children?.every((leg) => leg.multisport === null)).toBe(true);
  });

  test('a lone leg is an ordinary row with a badge naming the kind', () => {
    const [row] = toListRows(groupRows([LEGS[0] as ActivityRow]));
    expect(row).toMatchObject({
      key: 'a24',
      id: 24,
      sport: { name: 'Running' },
      distance: '10.0 km',
      multisport: 'Triathlon',
    });
  });

  test('a group with no distance shows a dash', () => {
    const [row] = toListRows(groupRows([LEGS[1] as ActivityRow, LEGS[3] as ActivityRow]));
    expect(row?.distance).toBe(DASH);
    expect(row?.sport.name).toBe('Triathlon');
  });
});

import { describe, expect, test } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { DASH } from '../../../shared/lib/units';
import { badgeVariant, toListRow } from './rows';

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

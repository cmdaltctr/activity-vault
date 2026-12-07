import { describe, expect, test } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { ActivityLap } from '../../../ipc/bindings/ActivityLap';
import { DASH } from '../../../shared/lib/units';
import { lapTable } from './laps';
import { WALK } from './test-detail';

/** A synthetic 1 km lap at 6 km/h. */
function lap(number: number, overrides: Partial<ActivityLap> = {}): ActivityLap {
  return {
    number,
    startTimeUtc: 1549001100 + (number - 1) * 600,
    elapsedTime: 610,
    movingTime: 600,
    timerTime: null,
    distance: 1000,
    avgSpeed: 1000 / 600,
    maxSpeed: 2,
    avgGap: null,
    avgHeartRate: 120,
    maxHeartRate: 130,
    ascent: 5,
    descent: 4,
    calories: 50,
    avgPower: null,
    avgCadence: null,
    ...overrides,
  };
}

const withLaps = (detail: ActivityDetail, laps: ActivityLap[]): ActivityDetail => ({
  ...detail,
  laps,
});

describe('lapTable (spec activity-detail, "Laps")', () => {
  test('an activity with 5 laps gives 5 rows, in lap order ("Activity with laps")', () => {
    const table = lapTable(
      withLaps(
        WALK,
        [1, 2, 3, 4, 5].map((n) => lap(n)),
      ),
    );
    expect(table.rows.map((row) => row.number)).toEqual(['1', '2', '3', '4', '5']);
  });

  test('no laps gives no rows, so the section is hidden ("Activity without laps")', () => {
    expect(lapTable(WALK).rows).toEqual([]);
  });

  test('walking laps show distance, m:ss duration, pace and heart rate', () => {
    const table = lapTable(withLaps(WALK, [lap(1)]));
    expect(table.columns).toEqual({ distance: true, speed: 'Pace' });
    expect(table.rows[0]).toEqual({
      id: 1,
      number: '1',
      distance: '1.0 km',
      duration: '10:00',
      speed: '10:00 min/km',
      heartRate: '120 bpm',
    });
  });

  test('a lap of an hour or more shows h:mm:ss', () => {
    const table = lapTable(withLaps(WALK, [lap(1, { movingTime: 3723 })]));
    expect(table.rows[0]?.duration).toBe('1:02:03');
  });

  test('cycling laps show speed in km/h', () => {
    const ride = withLaps({ ...WALK, sport: 'cycling' }, [lap(1, { avgSpeed: 25 / 3.6 })]);
    const table = lapTable(ride);
    expect(table.columns.speed).toBe('Speed');
    expect(table.rows[0]?.speed).toBe('25.0 km/h');
  });

  test('pool swim laps show metres and pace per 100 m', () => {
    const swim = withLaps({ ...WALK, sport: 'lap_swimming', distance: 630 }, [
      lap(1, { distance: 60, avgSpeed: 100 / 125 }),
    ]);
    const table = lapTable(swim);
    expect(table.columns.speed).toBe('Pace');
    expect(table.rows[0]?.distance).toBe('60 m');
    expect(table.rows[0]?.speed).toBe('2:05 min/100 m');
  });

  test('an activity with no distance has no distance or speed column', () => {
    const yoga = withLaps({ ...WALK, sport: 'yoga', distance: 0 }, [lap(1, { distance: 0 })]);
    expect(lapTable(yoga).columns).toEqual({ distance: false, speed: null });
  });

  test('missing lap values and a rest lap of 0 m show a dash', () => {
    const rest = lap(2, { distance: 0, avgSpeed: 0, movingTime: null, avgHeartRate: null });
    const row = lapTable(withLaps(WALK, [rest])).rows[0];
    expect(row).toMatchObject({ distance: DASH, duration: DASH, speed: DASH, heartRate: DASH });
  });
});

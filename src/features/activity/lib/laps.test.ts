import { describe, expect, test } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { ActivityLap } from '../../../ipc/bindings/ActivityLap';
import { DASH } from '../../../shared/lib/units';
import { formatTenthsDuration, lapTable, sortLapRows } from './laps';
import { WALK } from './test-detail';

/** A synthetic 1 km lap at 6 km/h. */
function lap(number: number, overrides: Partial<ActivityLap> = {}): ActivityLap {
  return {
    number,
    startTimeUtc: 1549001100 + (number - 1) * 600,
    elapsedTime: 610,
    movingTime: 600,
    timerTime: 369.9,
    distance: 1000,
    avgSpeed: 1000 / 600,
    maxSpeed: 2,
    avgGap: 1000 / 580,
    avgHeartRate: 146,
    maxHeartRate: 152,
    ascent: 24,
    descent: 95,
    calories: 50,
    avgPower: 210,
    avgCadence: 168,
    ...overrides,
  };
}

const withLaps = (detail: ActivityDetail, laps: ActivityLap[]): ActivityDetail => ({
  ...detail,
  laps,
});

describe('formatTenthsDuration', () => {
  test('formats tenths and rounds rollover seconds without 60s overflow', () => {
    expect(formatTenthsDuration(null)).toBe(DASH);
    expect(formatTenthsDuration(369.9)).toBe('6:09.9');
    expect(formatTenthsDuration(3723.4)).toBe('1:02:03.4');
    expect(formatTenthsDuration(59.96)).toBe('1:00.0');
  });
});

describe('lapTable', () => {
  test('computes cumulative time in file order and preserves it when sorted descending', () => {
    const laps = [
      lap(1, { timerTime: 362 }),
      lap(2, { timerTime: 360 }),
      lap(3, { timerTime: 300 }),
    ];
    const table = lapTable(withLaps(WALK, laps));
    expect(table.rows.map((r) => [r.laps, r.cumulativeTime])).toEqual([
      ['1', '6:02'],
      ['2', '12:02'],
      ['3', '17:02'],
    ]);

    const descending = sortLapRows(table.rows, 'descending');
    expect(descending.map((r) => [r.laps, r.cumulativeTime])).toEqual([
      ['3', '17:02'],
      ['2', '12:02'],
      ['1', '6:02'],
    ]);
  });

  test('no laps gives no rows', () => {
    expect(lapTable(WALK).rows).toEqual([]);
  });

  test('formats all 12 walking lap columns and the Summary row', () => {
    const detail: ActivityDetail = {
      ...WALK,
      sport: 'running',
      distance: 2000,
      avgSpeed: 1000 / 360,
      avgHeartRate: 148,
      maxHeartRate: 158,
      ascent: 48,
      descent: 190,
      avgPower: 215,
      avgCadence: 170,
      laps: [lap(1), lap(2, { timerTime: 352.1 })],
    };
    const table = lapTable(detail);
    expect(table.columns).toEqual({ distance: true, speedHeader: 'Avg Pace' });
    expect(table.rows[0]).toEqual({
      id: '1',
      isSummary: false,
      lapNumber: 1,
      laps: '1',
      time: '6:09.9',
      cumulativeTime: '6:10',
      distance: '1.00 km',
      speed: '10:00 min/km',
      avgGap: '9:40 min/km',
      avgHr: '146',
      maxHr: '152',
      ascent: '24 m',
      descent: '95 m',
      avgPower: '210 W',
      avgCadence: '168 spm',
    });
    expect(table.summary).toEqual({
      id: 'summary',
      isSummary: true,
      lapNumber: null,
      laps: 'Summary',
      time: '12:02.0',
      cumulativeTime: '12:02',
      distance: '2.00 km',
      speed: '6:00 min/km',
      avgGap: DASH,
      avgHr: '148',
      maxHr: '158',
      ascent: '48 m',
      descent: '190 m',
      avgPower: '215 W',
      avgCadence: '170 spm',
    });
  });

  test('cycling laps show Avg Speed and rpm cadence', () => {
    const ride = withLaps({ ...WALK, sport: 'cycling' }, [
      lap(1, { avgSpeed: 25 / 3.6, avgCadence: 85 }),
    ]);
    const table = lapTable(ride);
    expect(table.columns.speedHeader).toBe('Avg Speed');
    expect(table.rows[0]?.speed).toBe('25.0 km/h');
    expect(table.rows[0]?.avgCadence).toBe('85 rpm');
  });

  test('pool swim laps show metres and pace per 100 m', () => {
    const swim = withLaps({ ...WALK, sport: 'lap_swimming', distance: 630 }, [
      lap(1, { distance: 100, avgSpeed: 100 / 125 }),
    ]);
    const table = lapTable(swim);
    expect(table.columns.speedHeader).toBe('Avg Pace');
    expect(table.rows[0]?.distance).toBe('100 m');
    expect(table.rows[0]?.speed).toBe('2:05 min/100 m');
  });

  test('an activity with no distance hides only the distance column', () => {
    const yoga = withLaps({ ...WALK, sport: 'yoga', distance: 0 }, [lap(1, { distance: 0 })]);
    expect(lapTable(yoga).columns).toEqual({ distance: false, speedHeader: 'Avg Speed' });
  });

  test('missing lap values show a dash and fall back to movingTime when timerTime is null', () => {
    const rest = lap(2, {
      timerTime: null,
      movingTime: null,
      distance: 0,
      avgSpeed: 0,
      avgGap: null,
      avgHeartRate: null,
      maxHeartRate: null,
      ascent: null,
      descent: null,
      avgPower: null,
      avgCadence: null,
    });
    const row = lapTable(withLaps(WALK, [rest])).rows[0];
    expect(row).toMatchObject({
      time: DASH,
      cumulativeTime: DASH,
      distance: DASH,
      speed: DASH,
      avgGap: DASH,
      avgHr: DASH,
      maxHr: DASH,
      ascent: DASH,
      descent: DASH,
      avgPower: DASH,
      avgCadence: DASH,
    });
  });
});

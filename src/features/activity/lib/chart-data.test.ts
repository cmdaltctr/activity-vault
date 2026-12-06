import { describe, expect, test } from 'vitest';

import type { Series } from '../../../ipc/bindings/Series';
import {
  chartAverage,
  chartSeries,
  effectiveAxis,
  hasDistance,
  meanValue,
  xValues,
} from './chart-data';

/** A series of `n` samples with every column empty; tests fill in what they need. */
function series(columns: Partial<Series>): Series {
  const n = columns.time?.length ?? 0;
  const empty = (): (number | null)[] => Array.from({ length: n }, () => null);
  return {
    sampleCount: n,
    time: [],
    distance: empty(),
    altitude: empty(),
    heartRate: empty(),
    speed: empty(),
    cadence: empty(),
    temperature: empty(),
    ...columns,
  };
}

describe('hasDistance', () => {
  test('is true when any sample has a distance above 0 m', () => {
    expect(hasDistance(series({ time: [0, 1], distance: [null, 3] }))).toBe(true);
  });

  test('is false for an indoor activity with no distance or only 0 m (spec "Indoor activity")', () => {
    expect(hasDistance(series({ time: [0, 1], distance: [null, null] }))).toBe(false);
    expect(hasDistance(series({ time: [0, 1], distance: [0, 0] }))).toBe(false);
  });
});

describe('effectiveAxis', () => {
  test('keeps the user choice when the activity has distance', () => {
    expect(effectiveAxis('distance', true)).toBe('distance');
    expect(effectiveAxis('time', true)).toBe('time');
  });

  test('is always time when the activity has no distance', () => {
    expect(effectiveAxis('distance', false)).toBe('time');
  });
});

describe('xValues', () => {
  test('distance axis is kilometres, carrying the last value over missing samples', () => {
    const s = series({ time: [0, 1, 2, 3], distance: [null, 500, null, 1500] });
    expect(xValues(s, 'distance')).toEqual([0, 0.5, 0.5, 1.5]);
  });

  test('distance axis never goes backwards, so the cursor search stays valid', () => {
    const s = series({ time: [0, 1, 2], distance: [1000, 900, 2000] });
    expect(xValues(s, 'distance')).toEqual([1, 1, 2]);
  });

  test('time axis is the elapsed seconds (spec "Switch to time")', () => {
    const s = series({ time: [0, 5, 10], distance: [0, 10, 20] });
    expect(xValues(s, 'time')).toEqual([0, 5, 10]);
  });
});

describe('chartSeries', () => {
  test('heart rate and altitude give a heart-rate and an elevation chart (spec "Charts present")', () => {
    const s = series({ time: [0, 1], heartRate: [120, 125], altitude: [10, 0] });
    expect(chartSeries(s, 'cycling')).toEqual([
      { kind: 'heartRate', values: [120, 125] },
      { kind: 'elevation', values: [10, 0] },
    ]);
  });

  test('no heart rate gives no heart-rate chart (spec "Data type missing")', () => {
    const s = series({ time: [0, 1], heartRate: [null, null], altitude: [5, 6] });
    expect(chartSeries(s, 'cycling').map((c) => c.kind)).toEqual(['elevation']);
  });

  test('an altitude of 0 m is a real value, so a sea-level activity has an elevation chart', () => {
    const s = series({ time: [0, 1], altitude: [0, 0] });
    expect(chartSeries(s, 'cycling').map((c) => c.kind)).toEqual(['elevation']);
  });

  test('cycling speed is shown in km/h', () => {
    const s = series({ time: [0, 1], speed: [10, null] });
    expect(chartSeries(s, 'cycling')).toEqual([{ kind: 'speed', values: [36, null] }]);
  });

  test('walking shows pace in seconds per km, with a gap below 0.5 m/s (spec "Standing still")', () => {
    const s = series({ time: [0, 1, 2, 3], speed: [2, 0.49, 0.5, null] });
    expect(chartSeries(s, 'walking')).toEqual([{ kind: 'pace', values: [500, null, 2000, null] }]);
  });

  test('a speed column of only zeros gives no speed or pace chart (yoga)', () => {
    const s = series({ time: [0, 1], speed: [0, 0], heartRate: [80, 0] });
    expect(chartSeries(s, 'yoga').map((c) => c.kind)).toEqual(['heartRate']);
    expect(chartSeries(s, 'walking').map((c) => c.kind)).toEqual(['heartRate']);
  });
});

describe('meanValue and chartAverage', () => {
  test('meanValue averages finite non-null samples and returns null when empty', () => {
    expect(meanValue([null, 100, null, 140])).toBe(120);
    expect(meanValue([null, null])).toBeNull();
    expect(meanValue([10, Number.NaN, 20])).toBe(15);
  });

  test('chartAverage uses summary averages for heart rate, speed and pace, and series mean for elevation', () => {
    expect(chartAverage('heartRate', [110, 150], { avgHeartRate: 132, avgSpeed: null })).toBe(132);
    expect(chartAverage('heartRate', [110, 150], { avgHeartRate: null, avgSpeed: null })).toBe(130);
    expect(chartAverage('elevation', [100, 140], { avgHeartRate: null, avgSpeed: null })).toBe(120);
    expect(chartAverage('speed', [20, 30], { avgHeartRate: null, avgSpeed: 6.25 })).toBeCloseTo(
      22.5,
      9,
    );
    expect(chartAverage('speed', [20, null, 30], { avgHeartRate: null, avgSpeed: null })).toBe(25);
    expect(chartAverage('pace', [350, 450], { avgHeartRate: null, avgSpeed: 4 })).toBeCloseTo(
      250,
      9,
    );
    expect(chartAverage('pace', [350, null, 450], { avgHeartRate: null, avgSpeed: null })).toBe(
      400,
    );
  });
});

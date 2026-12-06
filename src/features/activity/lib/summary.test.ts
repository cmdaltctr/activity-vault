import { describe, expect, test } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { DASH } from '../../../shared/lib/units';
import { activitySubtitle, detailItems, heroItems, summaryItems } from './summary';
import { WALK } from './test-detail';

/** The summary as a label-to-value map. */
function summary(detail: ActivityDetail): Map<string, string> {
  return new Map(summaryItems(detail).map((item) => [item.label, item.value]));
}

describe('summaryItems (spec activity-detail, "Summary")', () => {
  test('lists every summary field, in order', () => {
    expect(summaryItems(WALK).map((item) => item.label)).toEqual([
      'Sport',
      'Date',
      'Start time',
      'Distance',
      'Elapsed time',
      'Moving time',
      'Pace',
      'Speed',
      'Ascent',
      'Descent',
      'Avg heart rate',
      'Max heart rate',
      'Calories',
      'Watch',
    ]);
  });

  test('shows local date and time, durations as h:mm and the watch', () => {
    const items = summary(WALK);
    expect(items.get('Sport')).toBe('Walking');
    expect(items.get('Date')).toBe('1 Feb 2019');
    expect(items.get('Start time')).toBe('07:05');
    expect(items.get('Elapsed time')).toBe('0:55');
    expect(items.get('Moving time')).toBe('0:50');
    expect(items.get('Ascent')).toBe('40 m');
    expect(items.get('Descent')).toBe('38 m');
    expect(items.get('Avg heart rate')).toBe('110 bpm');
    expect(items.get('Max heart rate')).toBe('131 bpm');
    expect(items.get('Calories')).toBe('250 kcal');
    expect(items.get('Watch')).toBe('Fenix 3 HR');
  });

  test('walking shows pace in min/km as well as speed ("Walking activity")', () => {
    const items = summary(WALK);
    expect(items.get('Distance')).toBe('5.0 km');
    expect(items.get('Pace')).toBe('10:00 min/km');
    expect(items.get('Speed')).toBe('6.0 km/h');
  });

  test('cycling shows speed in km/h and no pace ("Cycling activity")', () => {
    const items = summary({ ...WALK, sport: 'cycling', distance: 30000, avgSpeed: 25 / 3.6 });
    expect(items.get('Speed')).toBe('25.0 km/h');
    expect(items.has('Pace')).toBe(false);
  });

  test('a pool swim shows metres, pace per 100 m and the pool length ("Pool swim")', () => {
    const swim: ActivityDetail = {
      ...WALK,
      sport: 'lap_swimming',
      distance: 630,
      avgSpeed: 100 / 125,
      poolLength: 30,
      numLengths: 21,
      hasPositions: false,
    };
    const items = summary(swim);
    expect(items.get('Distance')).toBe('630 m');
    expect(items.get('Pace')).toBe('2:05 min/100 m');
    expect(items.get('Pool')).toBe('30 m');
    expect(items.has('Speed')).toBe(false);
    expect(summaryItems(swim).map((item) => `${item.label} ${item.value}`)).toContain('Pool 30 m');
  });

  test('a pool swim without a pool length shows a dash for it', () => {
    const swim = { ...WALK, sport: 'lap_swimming', distance: 630, poolLength: null };
    expect(summary(swim).get('Pool')).toBe(DASH);
  });

  test('a yoga session of 0 m shows time and heart rate, no distance, speed or pace', () => {
    const yoga = summary({ ...WALK, sport: 'yoga', distance: 0, avgSpeed: 0, ascent: null });
    expect(yoga.has('Distance')).toBe(false);
    expect(yoga.has('Speed')).toBe(false);
    expect(yoga.has('Pace')).toBe(false);
    expect(yoga.get('Moving time')).toBe('0:50');
    expect(yoga.get('Avg heart rate')).toBe('110 bpm');
  });

  test('a walk with no distance at all hides distance, pace and speed', () => {
    const items = summary({ ...WALK, distance: null });
    expect(items.has('Distance')).toBe(false);
    expect(items.has('Pace')).toBe(false);
    expect(items.has('Speed')).toBe(false);
  });

  test('a pool swim with no distance hides the pace but keeps the pool length', () => {
    const items = summary({ ...WALK, sport: 'lap_swimming', distance: 0, poolLength: 25 });
    expect(items.has('Pace')).toBe(false);
    expect(items.get('Pool')).toBe('25 m');
  });

  test('missing values show a dash, not zero', () => {
    const items = summary({
      ...WALK,
      avgHeartRate: null,
      maxHeartRate: null,
      calories: null,
      deviceProduct: null,
      avgSpeed: null,
    });
    expect(items.get('Avg heart rate')).toBe(DASH);
    expect(items.get('Max heart rate')).toBe(DASH);
    expect(items.get('Calories')).toBe(DASH);
    expect(items.get('Watch')).toBe(DASH);
    expect(items.get('Pace')).toBe(DASH);
    expect(items.get('Speed')).toBe(DASH);
  });

  test('an estimated time-zone offset is flagged on the start time (design D4)', () => {
    expect(summary({ ...WALK, offsetEstimated: true }).get('Start time')).toBe(
      '07:05 (estimated time zone)',
    );
  });
});

describe('heroItems, detailItems and activitySubtitle', () => {
  test('walking puts distance, moving time, pace and avg heart rate in hero and keeps speed in details', () => {
    expect(heroItems(WALK)).toEqual([
      { label: 'Distance', value: '5.0 km', isAccented: true },
      { label: 'Moving time', value: '0:50' },
      { label: 'Pace', value: '10:00 min/km' },
      { label: 'Avg heart rate', value: '110 bpm' },
    ]);
    const details = new Map(detailItems(WALK).map((item) => [item.label, item.value]));
    expect(details.get('Speed')).toBe('6.0 km/h');
    expect(details.has('Distance')).toBe(false);
    expect(details.get('Watch')).toBe('Fenix 3 HR');
  });

  test('yoga omits distance, pace and speed from hero and details', () => {
    const yoga = { ...WALK, sport: 'yoga', distance: 0, avgSpeed: 0 };
    expect(heroItems(yoga)).toEqual([
      { label: 'Moving time', value: '0:50', isAccented: true },
      { label: 'Elapsed time', value: '0:55' },
      { label: 'Avg heart rate', value: '110 bpm' },
      { label: 'Calories', value: '250 kcal' },
    ]);
    const labels = detailItems(yoga).map((item) => item.label);
    expect(labels).not.toContain('Distance');
    expect(labels).not.toContain('Pace');
    expect(labels).not.toContain('Speed');
  });

  test('activitySubtitle joins local date, start time and device when present', () => {
    expect(activitySubtitle(WALK)).toBe('1 Feb 2019 · 07:05 · Fenix 3 HR');
    expect(activitySubtitle({ ...WALK, deviceProduct: null, offsetEstimated: true })).toBe(
      '1 Feb 2019 · 07:05 (estimated time zone)',
    );
  });

  test('pool swim and cycling heroItems pick swim pace and speed respectively', () => {
    const swim: ActivityDetail = {
      ...WALK,
      sport: 'lap_swimming',
      distance: 630,
      avgSpeed: 100 / 125,
      poolLength: 30,
    };
    expect(heroItems(swim)).toEqual([
      { label: 'Distance', value: '630 m', isAccented: true },
      { label: 'Moving time', value: '0:50' },
      { label: 'Pace', value: '2:05 min/100 m' },
      { label: 'Avg heart rate', value: '110 bpm' },
    ]);
    const ride: ActivityDetail = {
      ...WALK,
      sport: 'cycling',
      distance: 30_000,
      avgSpeed: 25 / 3.6,
    };
    expect(heroItems(ride)).toEqual([
      { label: 'Distance', value: '30.0 km', isAccented: true },
      { label: 'Moving time', value: '0:50' },
      { label: 'Speed', value: '25.0 km/h' },
      { label: 'Avg heart rate', value: '110 bpm' },
    ]);
  });
});

import { describe, expect, test } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { activitySubtitle, hasDistance, heroItems } from './summary';
import { WALK } from './test-detail';

describe('heroItems, hasDistance and activitySubtitle', () => {
  test('walking puts distance, moving time, pace and avg heart rate in hero', () => {
    expect(heroItems(WALK)).toEqual([
      { label: 'Distance', value: '5.0 km', isAccented: true },
      { label: 'Moving time', value: '0:50' },
      { label: 'Pace', value: '10:00 min/km' },
      { label: 'Avg heart rate', value: '110 bpm' },
    ]);
  });

  test('yoga omits distance, pace and speed from hero', () => {
    const yoga = { ...WALK, sport: 'yoga', distance: 0, avgSpeed: 0 };
    expect(hasDistance(yoga.distance)).toBe(false);
    expect(heroItems(yoga)).toEqual([
      { label: 'Moving time', value: '0:50', isAccented: true },
      { label: 'Elapsed time', value: '0:55' },
      { label: 'Avg heart rate', value: '110 bpm' },
      { label: 'Calories', value: '250 kcal' },
    ]);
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

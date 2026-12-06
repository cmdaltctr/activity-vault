import { describe, expect, test } from 'vitest';
import {
  DASH,
  MIN_PACE_SPEED,
  formatCalories,
  formatDistance,
  formatElevation,
  formatHeartRate,
  formatPace,
  formatPoolDistance,
  formatSpeed,
  formatSwimPace,
  paceSecondsPerKm,
} from './units';

describe('DASH', () => {
  test('is one en dash, used for every missing value', () => {
    expect(DASH).toBe('–');
  });
});

describe('formatDistance (spec activity-list, "Units")', () => {
  test('12,345 metres is "12.3 km" (the spec example)', () => {
    expect(formatDistance(12345)).toBe('12.3 km');
  });

  test.each([
    [9800, '9.8 km'],
    [10_750, '10.8 km'],
    [400, '0.4 km'],
    [442_200, '442.2 km'],
    [1_234_560, '1,234.6 km'],
  ])('%d m is "%s"', (metres, text) => {
    expect(formatDistance(metres)).toBe(text);
  });

  test('a missing or 0 m distance is a dash (yoga, spec "Activity without distance")', () => {
    expect(formatDistance(null)).toBe(DASH);
    expect(formatDistance(0)).toBe(DASH);
  });
});

describe('formatPoolDistance', () => {
  test.each([
    [630, '630 m'],
    [30, '30 m'],
    [1500, '1,500 m'],
    [99.6, '100 m'],
  ])('%d m is "%s"', (metres, text) => {
    expect(formatPoolDistance(metres)).toBe(text);
  });

  test('missing or 0 is a dash', () => {
    expect(formatPoolDistance(null)).toBe(DASH);
    expect(formatPoolDistance(0)).toBe(DASH);
  });
});

describe('formatSpeed (km/h)', () => {
  test.each([
    [10, '36.0 km/h'],
    [7.03, '25.3 km/h'],
    [1.25, '4.5 km/h'],
  ])('%d m/s is "%s"', (speed, text) => {
    expect(formatSpeed(speed)).toBe(text);
  });

  test('missing or 0 is a dash', () => {
    expect(formatSpeed(null)).toBe(DASH);
    expect(formatSpeed(0)).toBe(DASH);
  });
});

describe('paceSecondsPerKm (design D9: a gap below 0.5 m/s)', () => {
  test('is seconds per kilometre', () => {
    expect(paceSecondsPerKm(4)).toBe(250);
    expect(paceSecondsPerKm(2)).toBe(500);
  });

  test('the gap threshold is 0.5 m/s', () => {
    expect(MIN_PACE_SPEED).toBe(0.5);
  });

  test('0.5 m/s still has a pace; anything slower is a gap (null)', () => {
    expect(paceSecondsPerKm(0.5)).toBe(2000);
    expect(paceSecondsPerKm(0.49)).toBeNull();
    expect(paceSecondsPerKm(0)).toBeNull();
    expect(paceSecondsPerKm(null)).toBeNull();
  });
});

describe('formatPace (min/km)', () => {
  test.each([
    [4, '4:10 min/km'],
    [1000 / 323, '5:23 min/km'],
    [1000 / 359.6, '6:00 min/km'],
    [1000 / 59.4, '0:59 min/km'],
  ])('%d m/s is "%s"', (speed, text) => {
    expect(formatPace(speed)).toBe(text);
  });

  test('missing, 0 or slower than 0.5 m/s is a dash, not a huge pace', () => {
    expect(formatPace(null)).toBe(DASH);
    expect(formatPace(0)).toBe(DASH);
    expect(formatPace(0.3)).toBe(DASH);
  });
});

describe('formatSwimPace (min/100 m, spec activity-detail "Pool swim")', () => {
  test.each([
    [1, '1:40 min/100 m'],
    [100 / 125, '2:05 min/100 m'],
    [0.4, '4:10 min/100 m'],
  ])('%d m/s is "%s"', (speed, text) => {
    expect(formatSwimPace(speed)).toBe(text);
  });

  test('missing or 0 is a dash', () => {
    expect(formatSwimPace(null)).toBe(DASH);
    expect(formatSwimPace(0)).toBe(DASH);
  });
});

describe('formatElevation (m)', () => {
  test.each([
    [123.4, '123 m'],
    [1234.5, '1,235 m'],
    [0, '0 m'],
  ])('%d m is "%s"', (metres, text) => {
    expect(formatElevation(metres)).toBe(text);
  });

  test('missing is a dash', () => {
    expect(formatElevation(null)).toBe(DASH);
  });
});

describe('formatHeartRate (bpm)', () => {
  test('rounds to whole beats', () => {
    expect(formatHeartRate(142.4)).toBe('142 bpm');
  });

  test('missing or 0 is a dash, not zero (spec "Missing values")', () => {
    expect(formatHeartRate(null)).toBe(DASH);
    expect(formatHeartRate(0)).toBe(DASH);
  });
});

describe('formatCalories (kcal)', () => {
  test('rounds to whole kilocalories with a thousands separator', () => {
    expect(formatCalories(450)).toBe('450 kcal');
    expect(formatCalories(1234.4)).toBe('1,234 kcal');
  });

  test('missing is a dash', () => {
    expect(formatCalories(null)).toBe(DASH);
  });
});

import { env } from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import {
  dateToUnixSeconds,
  localTimestampToUnixSeconds,
  roundToQuarterHour,
  utcOffset,
  zoneOffsetSeconds,
} from './time';

// FIT epoch (1989-12-31 00:00:00 UTC) in Unix seconds, written out so the test does not
// share a constant with the code under test.
const FIT_EPOCH = 631065600;
const HOUR = 3600;

const unix = (iso: string): number => Date.parse(iso) / 1000;

describe('dateToUnixSeconds', () => {
  test('converts a Date to whole Unix seconds', () => {
    expect(dateToUnixSeconds(new Date('2019-03-10T01:00:00Z'))).toBe(1552179600);
  });

  test('anything that is not a Date is null', () => {
    expect(dateToUnixSeconds(undefined)).toBeNull();
    expect(dateToUnixSeconds(1552179600)).toBeNull();
    expect(dateToUnixSeconds('2019-03-10T01:00:00Z')).toBeNull();
  });

  test('an invalid Date is null', () => {
    expect(dateToUnixSeconds(new Date(Number.NaN))).toBeNull();
  });
});

describe('localTimestampToUnixSeconds', () => {
  test('adds the FIT epoch to FIT-epoch seconds', () => {
    expect(localTimestampToUnixSeconds(921144600)).toBe(921144600 + FIT_EPOCH);
  });

  test('a missing or non-number value is null', () => {
    expect(localTimestampToUnixSeconds(undefined)).toBeNull();
    expect(localTimestampToUnixSeconds(new Date())).toBeNull();
    expect(localTimestampToUnixSeconds(Number.NaN)).toBeNull();
  });
});

describe('roundToQuarterHour', () => {
  test.each([
    [0, 0],
    [8 * HOUR, 8 * HOUR],
    [8 * HOUR + 7 * 60 + 29, 8 * HOUR],
    [8 * HOUR + 7 * 60 + 30, 8 * HOUR + 900],
    [8 * HOUR + 8 * 60, 8 * HOUR + 900],
    [5 * HOUR + 45 * 60 + 2, 5 * HOUR + 45 * 60],
    [-(5 * HOUR) - 3, -(5 * HOUR)],
    [-(3 * HOUR) - 30 * 60 - 400, -(3 * HOUR) - 30 * 60],
  ])('%i s rounds to %i s', (input, expected) => {
    expect(roundToQuarterHour(input)).toBe(expected);
  });

  test('a small negative offset rounds to plain 0, not -0', () => {
    expect(Object.is(roundToQuarterHour(-60), 0)).toBe(true);
  });
});

describe('zoneOffsetSeconds', () => {
  test.each([
    ['Australia/Perth', '2019-01-31T16:30:00Z', 8 * HOUR],
    ['Europe/London', '2019-01-15T12:00:00Z', 0],
    ['Europe/London', '2019-07-07T08:00:00Z', HOUR],
    ['America/New_York', '2019-07-07T08:00:00Z', -4 * HOUR],
    ['Asia/Kathmandu', '2019-07-07T08:00:00Z', 5 * HOUR + 45 * 60],
    ['UTC', '2019-07-07T08:00:00Z', 0],
  ])('%s at %s is %i s', (zone, iso, expected) => {
    expect(zoneOffsetSeconds(zone, unix(iso))).toBe(expected);
  });

  test('uses the offset at the given instant, across a DST change', () => {
    // London moved to BST at 01:00 UTC on 31 March 2019.
    expect(zoneOffsetSeconds('Europe/London', unix('2019-03-31T00:59:59Z'))).toBe(0);
    expect(zoneOffsetSeconds('Europe/London', unix('2019-03-31T01:00:00Z'))).toBe(HOUR);
  });

  test('an unknown zone throws a RangeError', () => {
    expect(() => zoneOffsetSeconds('Not/AZone', 0)).toThrow(RangeError);
  });
});

describe('utcOffset', () => {
  const stop = new Date('2019-03-10T01:30:00Z');
  const stopFit = unix('2019-03-10T01:30:00Z') - FIT_EPOCH;

  test('comes from activity localTimestamp minus timestamp', () => {
    const activity = { timestamp: stop, localTimestamp: stopFit + 8 * HOUR };
    expect(utcOffset(activity, 0, 'Europe/London')).toEqual({
      utcOffsetS: 8 * HOUR,
      offsetEstimated: false,
    });
  });

  test('is rounded to 15 minutes (clock drift between the two fields)', () => {
    const activity = { timestamp: stop, localTimestamp: stopFit + 8 * HOUR + 8 * 60 };
    expect(utcOffset(activity, 0, 'UTC').utcOffsetS).toBe(8 * HOUR + 900);
  });

  test('a negative offset works', () => {
    const activity = { timestamp: stop, localTimestamp: stopFit - 5 * HOUR };
    expect(utcOffset(activity, 0, 'UTC').utcOffsetS).toBe(-5 * HOUR);
  });

  test('falls back to the home zone at the start time, flagged as estimated', () => {
    const start = unix('2019-07-07T08:00:00Z');
    expect(utcOffset(undefined, start, 'Europe/London')).toEqual({
      utcOffsetS: HOUR,
      offsetEstimated: true,
    });
  });

  test('falls back when localTimestamp is missing', () => {
    const start = unix('2019-01-31T16:30:00Z');
    expect(utcOffset({ timestamp: stop }, start, 'Australia/Perth')).toEqual({
      utcOffsetS: 8 * HOUR,
      offsetEstimated: true,
    });
  });

  test('falls back when timestamp is missing', () => {
    const start = unix('2019-01-31T16:30:00Z');
    const activity = { localTimestamp: stopFit };
    expect(utcOffset(activity, start, 'Australia/Perth').offsetEstimated).toBe(true);
  });
});

describe('the result does not depend on the Mac time zone', () => {
  const saved = env.TZ;
  afterEach(() => {
    if (saved === undefined) delete env.TZ;
    else env.TZ = saved;
  });

  test.each([
    ['America/Los_Angeles', 8 * 60],
    ['Asia/Tokyo', -9 * 60],
  ])('under TZ=%s', (tz, expectedMinutes) => {
    env.TZ = tz;
    // Proves the process zone really changed (getTimezoneOffset is UTC minus local).
    expect(new Date('2019-01-15T00:00:00Z').getTimezoneOffset()).toBe(expectedMinutes);
    const start = unix('2019-01-31T16:30:00Z');
    expect(utcOffset(undefined, start, 'Australia/Perth')).toEqual({
      utcOffsetS: 8 * HOUR,
      offsetEstimated: true,
    });
    expect(zoneOffsetSeconds('Europe/London', unix('2019-07-07T08:00:00Z'))).toBe(HOUR);
  });
});

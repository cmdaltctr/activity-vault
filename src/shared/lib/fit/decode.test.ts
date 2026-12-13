import { CrcCalculator, Decoder, Encoder } from '@garmin/fitsdk';
import { readFileSync } from 'node:fs';
import { env } from 'node:process';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import { decode } from './decode';
import type { DecodeResult } from './types';

// Synthetic fixtures made by scripts/make-fixtures.mjs. Expected numbers are the values the
// script writes, rounded to each field's FIT scale (TDR-005): distance 0.01 m, speed
// 0.001 m/s, altitude 0.2 m.
const HOUR = 3600;
const SERIAL = 1234567890;
// FIT global message numbers (the SDK types Profile.MesgNum as a plain record).
const FILE_ID = 0;
const SESSION = 18;

// Vitest runs from the project root (also inside the Stryker sandbox).
const fixture = (name: string): Uint8Array => readFileSync(`fixtures/fit/${name}`);

const unix = (iso: string): number => Date.parse(iso) / 1000;

/** Every leg of an activity fixture; fails the test for any other result. */
function legsOf(name: string, zone = 'UTC'): ParsedActivity[] {
  const result = decode(fixture(name), zone);
  if (result.kind !== 'activity')
    throw new Error(`${name}: expected an activity, got ${result.kind}`);
  return result.activities;
}

/** The one activity of a single-session fixture; fails the test unless there is exactly one. */
function activity(name: string, zone = 'UTC'): ParsedActivity {
  const all = legsOf(name, zone);
  const [only] = all;
  if (all.length !== 1 || only === undefined)
    throw new Error(`${name}: got ${String(all.length)} legs`);
  return only;
}

/** The reason of a damaged result; fails the test for any other result. */
function reasonOf(result: DecodeResult): string {
  if (result.kind !== 'damaged') throw new Error(`expected damaged, got ${result.kind}`);
  return result.reason;
}

function columnLengths(a: ParsedActivity): number[] {
  return Object.values(a.streams).map((column) => column.length);
}

describe('walk-gps-hr.fit (GPS, heart rate, 2 laps, UTC+8)', () => {
  test('summary in SI units', () => {
    const a = activity('walk-gps-hr.fit');
    expect(a).toMatchObject({
      deviceSerial: SERIAL,
      deviceProduct: null,
      timeCreated: unix('2019-03-10T01:00:00Z'),
      sport: 'walking',
      subSport: null,
      startTimeUtc: unix('2019-03-10T01:00:00Z'),
      utcOffsetS: 8 * HOUR,
      offsetEstimated: false,
      distance: 2523.89,
      elapsedTime: 1800,
      movingTime: 1800,
      avgHeartRate: 100,
      maxHeartRate: 108,
      avgSpeed: 1.402,
      maxSpeed: 1.47,
      poolLength: null,
      numLengths: null,
    });
  });

  test('two laps, the second starting at the first one end', () => {
    const a = activity('walk-gps-hr.fit');
    expect(a.laps).toHaveLength(2);
    expect(a.laps[0]).toMatchObject({ startTimeUtc: a.startTimeUtc, elapsedTime: 900 });
    expect(a.laps[1]?.startTimeUtc).toBe(a.startTimeUtc + 900);
    expect(a.laps.every((lap) => !Object.keys(lap).some((k) => /lat|long|position/i.test(k)))).toBe(
      true,
    );
  });

  test('streams: 361 samples every 5 s, positions in degrees', () => {
    const a = activity('walk-gps-hr.fit');
    expect(columnLengths(a)).toEqual(Array<number>(9).fill(361));
    expect(a.streams.time.slice(0, 3)).toEqual([0, 5, 10]);
    expect(a.streams.time.at(-1)).toBe(1800);
    // First sample is 300 m north of the park centre (-31.9605, 115.835).
    expect(a.streams.lat[0]).toBeCloseTo(-31.9605 + 300 / 111320, 6);
    expect(a.streams.lon[0]).toBeCloseTo(115.835, 6);
    expect(a.streams.altitude[0]).toBe(45);
    expect(a.streams.heartRate[0]).toBe(100);
    expect(a.streams.speed[0]).toBe(1.4);
    expect(a.streams.distance.slice(0, 2)).toEqual([0, 7.02]);
    expect(a.streams.cadence.every((v) => v === null)).toBe(true);
    expect(a.streams.temperature.every((v) => v === null)).toBe(true);
  });
});

describe('ride-indoor.fit (no distance, no GPS, UTC+1)', () => {
  test('indoor cycling key, no distance or speed', () => {
    const a = activity('ride-indoor.fit');
    expect(a).toMatchObject({
      sport: 'indoor_cycling',
      subSport: 'indoor_cycling',
      utcOffsetS: HOUR,
      distance: null,
      avgSpeed: null,
      maxSpeed: null,
      elapsedTime: 3600,
    });
  });

  test('heart rate and cadence series, no route', () => {
    const a = activity('ride-indoor.fit');
    expect(a.streams.heartRate.every((v) => typeof v === 'number')).toBe(true);
    expect(a.streams.cadence.every((v) => typeof v === 'number')).toBe(true);
    expect(a.streams.lat.every((v) => v === null)).toBe(true);
    expect(a.streams.distance.every((v) => v === null)).toBe(true);
  });
});

describe('swim-pool.fit (30 m pool, 20 lengths)', () => {
  test('lap swimming with pool length and lengths', () => {
    const a = activity('swim-pool.fit');
    expect(a).toMatchObject({
      sport: 'lap_swimming',
      subSport: 'lap_swimming',
      poolLength: 30,
      numLengths: 20,
      distance: 600,
      elapsedTime: 720,
      utcOffsetS: 8 * HOUR,
    });
    expect(a.laps.map((lap) => lap.distance)).toEqual([300, 300]);
    expect(a.streams.lat.every((v) => v === null)).toBe(true);
  });
});

describe('yoga.fit (training/yoga, distance 0, no laps)', () => {
  test('keyed as yoga, distance 0 stored as null, no laps', () => {
    const a = activity('yoga.fit');
    expect(a).toMatchObject({ sport: 'yoga', subSport: 'yoga', distance: null, laps: [] });
    expect(a.elapsedTime).toBe(2400);
    expect(a.streams.time).toHaveLength(241);
  });
});

describe('no-serial-no-local-time.fit', () => {
  test('serial 0 and an estimated offset from the home zone', () => {
    const a = activity('no-serial-no-local-time.fit', 'Australia/Perth');
    expect(a).toMatchObject({ deviceSerial: 0, utcOffsetS: 8 * HOUR, offsetEstimated: true });
  });

  test('the estimate follows the zone passed in (London in July is UTC+1)', () => {
    const a = activity('no-serial-no-local-time.fit', 'Europe/London');
    expect(a).toMatchObject({ utcOffsetS: HOUR, offsetEstimated: true });
  });
});

describe('ride-10k.fit', () => {
  test('10,000 samples, every column the same length', () => {
    const a = activity('ride-10k.fit');
    expect(columnLengths(a)).toEqual(Array<number>(9).fill(10000));
    expect(a.streams.time.at(-1)).toBe(9999);
    expect(a.laps).toHaveLength(4);
  });
});

describe('run-utc8-local-midnight.fit (00:30 local on 1 February, UTC+8)', () => {
  const saved = env.TZ;
  afterEach(() => {
    if (saved === undefined) delete env.TZ;
    else env.TZ = saved;
  });

  test.each([
    ['America/Los_Angeles', 8 * 60],
    ['Asia/Tokyo', -9 * 60],
  ])('counts in February under TZ=%s', (tz, minutesBehindUtc) => {
    env.TZ = tz;
    // Proves the process zone really changed (getTimezoneOffset is UTC minus local).
    expect(new Date('2019-01-15T00:00:00Z').getTimezoneOffset()).toBe(minutesBehindUtc);
    const a = activity('run-utc8-local-midnight.fit', 'Europe/London');
    expect(a.startTimeUtc).toBe(unix('2019-01-31T16:30:00Z'));
    expect(a.utcOffsetS).toBe(8 * HOUR);
    const local = new Date((a.startTimeUtc + a.utcOffsetS) * 1000);
    expect([local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate()]).toEqual([
      2019, 2, 1,
    ]);
    expect([local.getUTCHours(), local.getUTCMinutes()]).toEqual([0, 30]);
  });
});

describe('files that are not imported', () => {
  test('settings.fit is not an activity', () => {
    expect(decode(fixture('settings.fit'), 'UTC')).toEqual({ kind: 'not_activity' });
  });

  test('damaged.fit (truncated) is damaged with a reason', () => {
    const result = decode(fixture('damaged.fit'), 'UTC');
    expect(reasonOf(result)).toMatch(/check/);
  });

  test('bytes that are not FIT are damaged', () => {
    const result = decode(new TextEncoder().encode('not a fit file, just text'), 'UTC');
    expect(reasonOf(result)).toMatch(/not a FIT file/);
  });

  test('a file with a valid checksum that the decoder cannot read is damaged', () => {
    const bytes = fixture('walk-gps-hr.fit').slice();
    // Byte 14 is the first record header (a definition). Make it a data message for a
    // local type with no definition, then recompute the file CRC so integrity passes.
    bytes[14] = 0x0f;
    const crc = CrcCalculator.calculateCRC(bytes, 0, bytes.length - 2);
    bytes[bytes.length - 2] = crc & 0xff;
    bytes[bytes.length - 1] = crc >> 8;
    const result = decode(bytes, 'UTC');
    expect(reasonOf(result)).toMatch(/could not be read/);
  });

  test('a decoder that throws is damaged, not a failed run', () => {
    // The SDK catches its own errors today; this guards a future SDK that throws instead.
    const read = vi.spyOn(Decoder.prototype, 'read').mockImplementationOnce(() => {
      throw new TypeError('unexpected message shape');
    });
    try {
      expect(decode(fixture('walk-gps-hr.fit'), 'UTC')).toEqual({
        kind: 'damaged',
        reason: 'The file could not be read.',
      });
    } finally {
      read.mockRestore();
    }
  });

  test('a normaliser fault that is not about the file reaches the caller', () => {
    // An unknown home zone is the app's fault: the file must not be called damaged.
    expect(() => decode(fixture('no-serial-no-local-time.fit'), 'Not/A_Zone')).toThrow(RangeError);
  });
});

describe('device product', () => {
  test('a Garmin product number decodes to its snake_case name', () => {
    const start = new Date('2019-03-10T01:00:00Z');
    const fileId: Record<string, unknown> = {
      type: 'activity',
      manufacturer: 'garmin',
      product: 2413,
      serialNumber: SERIAL,
      timeCreated: start,
    };
    const session: Record<string, unknown> = {
      startTime: start,
      timestamp: start,
      sport: 'running',
    };
    const encoder = new Encoder();
    encoder.onMesg(FILE_ID, fileId);
    encoder.onMesg(SESSION, session);
    const result = decode(encoder.close(), 'UTC');
    expect(result).toMatchObject({
      kind: 'activity',
      activities: [{ deviceProduct: 'fenix3_hr' }],
    });
  });
});

describe('single-session fixtures (design D1 step 1)', () => {
  test.each([
    'walk-gps-hr.fit',
    'ride-indoor.fit',
    'swim-pool.fit',
    'yoga.fit',
    'no-serial-no-local-time.fit',
    'ride-10k.fit',
    'run-utc8-local-midnight.fit',
  ])('%s gives one activity, index 0, no multisport kind', (name) => {
    const all = legsOf(name);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ sessionIndex: 0, multisport: null });
  });
});

describe('triathlon.fit (swim, T1, bike, T2, run; lap indices; UTC+8)', () => {
  const START = unix('2019-09-15T00:00:00Z');
  const legs = legsOf('triathlon.fit');

  test('five activities in start order with their own sport keys and index', () => {
    expect(legs.map((a) => [a.sessionIndex, a.sport, a.startTimeUtc - START])).toEqual([
      [0, 'open_water', 0],
      [1, 'transition', 600],
      [2, 'cycling', 690],
      [3, 'transition', 1630],
      [4, 'running', 1690],
    ]);
    expect(legs.every((a) => a.multisport === 'triathlon')).toBe(true);
  });

  test('every leg shares the serial, product, time created and offset', () => {
    for (const a of legs) {
      expect(a).toMatchObject({
        deviceSerial: SERIAL,
        deviceProduct: null,
        timeCreated: START,
        utcOffsetS: 8 * HOUR,
        offsetEstimated: false,
      });
    }
  });

  test('each leg has its own totals from its session', () => {
    expect(legs.map((a) => [a.distance, a.elapsedTime])).toEqual([
      [540.34, 600],
      [138.26, 90],
      [7265.65, 900],
      [85.46, 60],
      [3604.04, 1200],
    ]);
  });

  test('each leg has its own laps (by lap index) and streams from 0 at its start', () => {
    expect(legs.map((a) => a.laps.length)).toEqual([1, 1, 2, 1, 2]);
    expect(legs.map((a) => a.streams.time.length)).toEqual([120, 18, 181, 12, 241]);
    expect(legs.map((a) => [a.streams.time[0], a.streams.time.at(-1)])).toEqual([
      [0, 595],
      [0, 85],
      [0, 900],
      [0, 55],
      [0, 1200],
    ]);
    expect(legs.every((a) => columnLengths(a).every((n) => n === a.streams.time.length))).toBe(
      true,
    );
  });

  test('each leg takes its own session heart-rate zones', () => {
    expect(legs.map((a) => a.hrZones?.zones.map((z) => z.seconds))).toEqual([
      [600, 0, 0, 0, 0],
      [0, 90, 0, 0, 0],
      [190, 710, 0, 0, 0],
      [0, 60, 0, 0, 0],
      [0, 375, 825, 0, 0],
    ]);
  });

  test('running best efforts come from the run leg only', () => {
    const running = (a: ParsedActivity): string[] =>
      a.bestEfforts.filter((e) => e.sportGroup === 'running').map((e) => e.category);
    expect(legs.map(running)).toEqual([[], [], [], [], ['1k', '1mi', 'longest_run']]);
    const longest = legs[4]?.bestEfforts.find((e) => e.category === 'longest_run');
    expect(longest?.value).toBe(3604.04);
  });
});

describe('triathlon-summary-first.fit', () => {
  test('gives exactly the same activities as the summary-last file', () => {
    expect(legsOf('triathlon-summary-first.fit')).toEqual(legsOf('triathlon.fit'));
  });
});

describe('duathlon-no-lap-index.fit (run, bike, run; laps placed by start time)', () => {
  const legs = legsOf('duathlon-no-lap-index.fit');

  test('three duathlon legs with their own laps and records', () => {
    expect(legs.map((a) => [a.sessionIndex, a.sport, a.multisport])).toEqual([
      [0, 'running', 'duathlon'],
      [1, 'cycling', 'duathlon'],
      [2, 'running', 'duathlon'],
    ]);
    expect(legs.map((a) => a.distance)).toEqual([1801.12, 9010.1, 1741.08]);
    expect(legs.map((a) => a.laps.length)).toEqual([1, 2, 1]);
    expect(legs.map((a) => a.streams.time.length)).toEqual([120, 240, 121]);
  });

  test('every leg shares the time created and offset', () => {
    for (const a of legs) {
      expect(a).toMatchObject({ timeCreated: unix('2019-10-20T23:30:00Z'), utcOffsetS: 8 * HOUR });
    }
  });
});

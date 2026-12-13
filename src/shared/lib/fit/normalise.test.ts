import { describe, expect, test } from 'vitest';
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import { normalise } from './normalise';
import type { DecodedMessages, DecodeResult, FitMesg } from './types';

// Crafted messages in the shape the @garmin/fitsdk Decoder returns by default: enums as
// camelCase strings, date_time fields as Date, local_date_time as FIT-epoch seconds.
const FIT_EPOCH = 631065600;
const HOUR = 3600;
const START = new Date('2020-02-01T06:00:00Z');
const START_S = Date.parse('2020-02-01T06:00:00Z') / 1000;

const at = (seconds: number): Date => new Date(START.getTime() + seconds * 1000);
const fitSeconds = (date: Date): number => date.getTime() / 1000 - FIT_EPOCH;

function session(extra: FitMesg = {}): FitMesg {
  return {
    startTime: START,
    timestamp: at(600),
    sport: 'running',
    subSport: 'generic',
    totalElapsedTime: 600,
    totalTimerTime: 590,
    totalDistance: 1500,
    totalAscent: 12,
    totalDescent: 10,
    avgHeartRate: 140,
    maxHeartRate: 160,
    totalCalories: 120,
    avgSpeed: 2.5,
    maxSpeed: 3.1,
    ...extra,
  };
}

function messages(extra: Partial<DecodedMessages> = {}): DecodedMessages {
  return {
    fileIdMesgs: [{ type: 'activity', serialNumber: 42, timeCreated: at(-5) }],
    sessionMesgs: [session()],
    activityMesgs: [{ timestamp: at(600), localTimestamp: fitSeconds(at(600)) + 3 * HOUR }],
    lapMesgs: [],
    recordMesgs: [],
    ...extra,
  };
}

/** Every leg of an activity file; fails the test for any other result. */
function legs(input: DecodedMessages, zone = 'UTC'): ParsedActivity[] {
  const result = normalise(input, zone);
  if (result.kind !== 'activity') throw new Error(`expected an activity, got ${result.kind}`);
  return result.activities;
}

/** The one activity of a single-session file; fails the test unless there is exactly one. */
function activity(input: DecodedMessages, zone = 'UTC'): ParsedActivity {
  const all = legs(input, zone);
  const [only] = all;
  if (all.length !== 1 || only === undefined)
    throw new Error(`expected one, got ${String(all.length)}`);
  return only;
}

/** The reason of a damaged result; fails the test for any other result. */
function reasonOf(result: DecodeResult): string {
  if (result.kind !== 'damaged') throw new Error(`expected damaged, got ${result.kind}`);
  return result.reason;
}

describe('file type and required messages', () => {
  test('a file whose type is not activity is not_activity', () => {
    for (const type of ['settings', 'monitoringB', undefined]) {
      const input = messages({ fileIdMesgs: [{ type, serialNumber: 42 }] });
      expect(normalise(input, 'UTC')).toEqual({ kind: 'not_activity' });
    }
  });

  test('a file with no file_id message is not_activity', () => {
    expect(normalise(messages({ fileIdMesgs: [] }), 'UTC')).toEqual({ kind: 'not_activity' });
    // The SDK leaves out the key of a message type the file does not contain.
    expect(normalise({}, 'UTC')).toEqual({ kind: 'not_activity' });
  });

  test('an activity file with no session is damaged, with a reason', () => {
    const result = normalise(messages({ sessionMesgs: [] }), 'UTC');
    expect(reasonOf(result)).toMatch(/session/);
    const fileIdMesgs = [{ type: 'activity', serialNumber: 42 }];
    expect(reasonOf(normalise({ fileIdMesgs }, 'UTC'))).toMatch(/session/);
  });

  test('an unknown home time zone is a bug, not a damaged file: it throws', () => {
    const input = messages({ activityMesgs: [] });
    expect(() => normalise(input, 'Not/AZone')).toThrow(RangeError);
  });

  test('a session with no start time is damaged', () => {
    const result = normalise(
      messages({ sessionMesgs: [session({ startTime: undefined })] }),
      'UTC',
    );
    expect(reasonOf(result)).toMatch(/start time/);
  });

  test('a lap with no start time is damaged', () => {
    const result = normalise(messages({ lapMesgs: [{ totalElapsedTime: 10 }] }), 'UTC');
    expect(reasonOf(result)).toMatch(/lap/);
  });
});

describe('summary fields', () => {
  test('maps the session fields in SI units', () => {
    const a = activity(messages());
    expect(a).toMatchObject({
      deviceSerial: 42,
      timeCreated: START_S - 5,
      sport: 'running',
      subSport: null,
      startTimeUtc: START_S,
      utcOffsetS: 3 * HOUR,
      offsetEstimated: false,
      distance: 1500,
      elapsedTime: 600,
      movingTime: 590,
      ascent: 12,
      descent: 10,
      avgHeartRate: 140,
      maxHeartRate: 160,
      calories: 120,
      avgSpeed: 2.5,
      maxSpeed: 3.1,
      poolLength: null,
      numLengths: null,
      laps: [],
    });
  });

  test('a missing serial becomes 0', () => {
    const a = activity(messages({ fileIdMesgs: [{ type: 'activity' }] }));
    expect(a.deviceSerial).toBe(0);
  });

  test('a missing time_created falls back to the session start', () => {
    const a = activity(messages({ fileIdMesgs: [{ type: 'activity', serialNumber: 42 }] }));
    expect(a.timeCreated).toBe(START_S);
  });

  test('a distance of 0 becomes null (yoga, strength)', () => {
    expect(
      activity(messages({ sessionMesgs: [session({ totalDistance: 0 })] })).distance,
    ).toBeNull();
  });

  test('missing fields become null', () => {
    const bare = { startTime: START, sport: 'training', subSport: 'yoga' };
    const a = activity(messages({ sessionMesgs: [bare] }));
    expect(a).toMatchObject({
      distance: null,
      elapsedTime: null,
      movingTime: null,
      ascent: null,
      descent: null,
      avgHeartRate: null,
      maxHeartRate: null,
      calories: null,
      avgSpeed: null,
      maxSpeed: null,
      poolLength: null,
      numLengths: null,
      deviceProduct: null,
    });
  });

  test('moving time prefers totalMovingTime over timer time', () => {
    const a = activity(messages({ sessionMesgs: [session({ totalMovingTime: 555 })] }));
    expect(a.movingTime).toBe(555);
  });

  test('speeds prefer the enhanced fields', () => {
    const s = session({ enhancedAvgSpeed: 2.75, enhancedMaxSpeed: 3.25 });
    const a = activity(messages({ sessionMesgs: [s] }));
    expect([a.avgSpeed, a.maxSpeed]).toEqual([2.75, 3.25]);
  });

  test('a pool swim keeps pool length (m) and number of lengths', () => {
    const s = session({
      sport: 'swimming',
      subSport: 'lapSwimming',
      poolLength: 25,
      numLengths: 40,
    });
    const a = activity(messages({ sessionMesgs: [s] }));
    expect(a).toMatchObject({
      sport: 'lap_swimming',
      subSport: 'lap_swimming',
      poolLength: 25,
      numLengths: 40,
    });
  });

  test('the Garmin product name is snake_case', () => {
    const fileId = { type: 'activity', serialNumber: 42, garminProduct: 'fenix3Hr', product: 2413 };
    expect(activity(messages({ fileIdMesgs: [fileId] })).deviceProduct).toBe('fenix3_hr');
  });

  test('a bare product number is not a name', () => {
    const fileId = { type: 'activity', serialNumber: 42, product: 1 };
    expect(activity(messages({ fileIdMesgs: [fileId] })).deviceProduct).toBeNull();
  });

  test('a numeric garminProduct (unknown model) is not a name', () => {
    const fileId = { type: 'activity', serialNumber: 42, garminProduct: 65000 };
    expect(activity(messages({ fileIdMesgs: [fileId] })).deviceProduct).toBeNull();
  });
});

describe('local time offset', () => {
  test('is rounded to 15 minutes', () => {
    const local = fitSeconds(at(600)) + 8 * HOUR + 8 * 60;
    const a = activity(
      messages({ activityMesgs: [{ timestamp: at(600), localTimestamp: local }] }),
    );
    expect(a.utcOffsetS).toBe(8 * HOUR + 900);
    expect(a.offsetEstimated).toBe(false);
  });

  test('without localTimestamp comes from the home zone, flagged as estimated', () => {
    const a = activity(messages({ activityMesgs: [] }), 'Australia/Perth');
    expect(a.utcOffsetS).toBe(8 * HOUR);
    expect(a.offsetEstimated).toBe(true);
  });
});

describe('laps', () => {
  const lap = (start: number, extra: FitMesg = {}): FitMesg => ({
    startTime: at(start),
    timestamp: at(start + 300),
    totalElapsedTime: 300,
    totalTimerTime: 295,
    totalDistance: 750,
    avgSpeed: 2.5,
    maxSpeed: 3,
    avgHeartRate: 138,
    maxHeartRate: 150,
    totalAscent: 6,
    totalDescent: 5,
    totalCalories: 60,
    startPositionLat: 1,
    startPositionLong: 2,
    endPositionLat: 3,
    endPositionLong: 4,
    ...extra,
  });

  test('come from lap messages in file order, without positions', () => {
    const a = activity(messages({ lapMesgs: [lap(0), lap(300, { totalDistance: 0 })] }));
    expect(a.laps).toEqual([
      {
        startTimeUtc: START_S,
        elapsedTime: 300,
        movingTime: 295,
        timerTime: 295,
        distance: 750,
        avgSpeed: 2.5,
        maxSpeed: 3,
        avgGap: null,
        avgHeartRate: 138,
        maxHeartRate: 150,
        ascent: 6,
        descent: 5,
        calories: 60,
        avgPower: null,
        avgCadence: null,
      },
      expect.objectContaining({ startTimeUtc: START_S + 300, distance: 0 }),
    ]);
  });

  test('prefer moving time and enhanced speeds', () => {
    const extra = { totalMovingTime: 280, enhancedAvgSpeed: 2.6, enhancedMaxSpeed: 3.3 };
    const [first] = activity(messages({ lapMesgs: [lap(0, extra)] })).laps;
    expect(first).toMatchObject({ movingTime: 280, avgSpeed: 2.6, maxSpeed: 3.3 });
  });

  test('missing lap fields are null', () => {
    const [first] = activity(messages({ lapMesgs: [{ startTime: START }] })).laps;
    expect(first).toEqual({
      startTimeUtc: START_S,
      elapsedTime: null,
      movingTime: null,
      timerTime: null,
      distance: null,
      avgSpeed: null,
      maxSpeed: null,
      avgGap: null,
      avgHeartRate: null,
      maxHeartRate: null,
      ascent: null,
      descent: null,
      calories: null,
      avgPower: null,
      avgCadence: null,
    });
  });

  test('extracts rich session and lap metrics with doubled cadence and steps for foot sports', () => {
    const run = activity(
      messages({
        sessionMesgs: [
          {
            startTime: START,
            sport: 'running',
            totalTimerTime: 1200,
            totalElapsedTime: 1250,
            totalCycles: 1500,
            avgCadence: 86,
            maxCadence: 95,
            avgPower: 280,
            maxPower: 410,
            totalTrainingEffect: 3.4,
            totalAnaerobicTrainingEffect: 1.2,
          },
        ],
        lapMesgs: [
          {
            startTime: START,
            totalTimerTime: 600,
            avgGradeAdjustedSpeed: 3.8,
            avgPower: 290,
            avgCadence: 88,
          },
        ],
        recordMesgs: [
          { timestamp: at(0), altitude: 52 },
          { timestamp: at(10), altitude: 74 },
        ],
      }),
    );
    expect(run.timerTime).toBe(1200);
    expect(run.minAltitude).toBe(52);
    expect(run.maxAltitude).toBe(74);
    expect(run.avgCadence).toBe(172);
    expect(run.maxCadence).toBe(190);
    expect(run.steps).toBe(3000);
    expect(run.avgPower).toBe(280);
    expect(run.maxPower).toBe(410);
    expect(run.aerobicTrainingEffect).toBe(3.4);
    expect(run.anaerobicTrainingEffect).toBe(1.2);
    expect(run.laps[0]).toMatchObject({
      timerTime: 600,
      avgGap: 3.8,
      avgPower: 290,
      avgCadence: 176,
    });

    const ride = activity(
      messages({
        sessionMesgs: [
          {
            startTime: START,
            sport: 'cycling',
            avgCadence: 86,
            maxCadence: 112,
            totalCycles: 5000,
          },
        ],
        lapMesgs: [{ startTime: START, avgCadence: 85 }],
      }),
    );
    expect(ride.avgCadence).toBe(86);
    expect(ride.maxCadence).toBe(112);
    expect(ride.steps).toBeNull();
    expect(ride.laps[0]?.avgCadence).toBe(85);
  });
});

describe('foot sports are decided by the FIT sport, not the grouping key', () => {
  /** A session of `sport/subSport` with FIT stride cadence 85/95 and 1500 cycles, one lap. */
  function footInput(sport: string, subSport: string): DecodedMessages {
    return messages({
      sessionMesgs: [
        session({ sport, subSport, avgCadence: 85, maxCadence: 95, totalCycles: 1500 }),
      ],
      lapMesgs: [{ startTime: START, totalTimerTime: 600, avgCadence: 84 }],
    });
  }

  test.each([
    ['running', 'indoorRunning', 'indoor_running'],
    ['running', 'street', 'street'],
    ['running', 'track', 'track'],
    ['running', 'virtualActivity', 'virtual_activity'],
    ['running', 'ultra', 'ultra'],
    ['running', 'obstacle', 'obstacle'],
    ['walking', 'indoorWalking', 'indoor_walking'],
    ['walking', 'casualWalking', 'casual_walking'],
    ['walking', 'speedWalking', 'speed_walking'],
    ['hiking', 'generic', 'hiking'],
    ['mountaineering', 'generic', 'mountaineering'],
    ['fitnessEquipment', 'treadmill', 'treadmill'],
  ])('%s/%s doubles cadence in session and laps and counts steps', (sport, subSport, key) => {
    const a = activity(footInput(sport, subSport));
    expect(a.sport).toBe(key);
    expect([a.avgCadence, a.maxCadence, a.steps]).toEqual([170, 190, 3000]);
    expect(a.laps[0]?.avgCadence).toBe(168);
  });

  test.each([
    ['cycling', 'virtualActivity'],
    ['cycling', 'indoorCycling'],
    ['fitnessEquipment', 'elliptical'],
  ])('%s/%s keeps raw rpm and has no steps', (sport, subSport) => {
    const a = activity(footInput(sport, subSport));
    expect([a.avgCadence, a.maxCadence, a.steps]).toEqual([85, 95, null]);
    expect(a.laps[0]?.avgCadence).toBe(84);
  });

  /** 5.2 km at a steady 4 m/s, so every running distance up to 5k has a best effort. */
  function effortsOf(sport: string, subSport: string): string[] {
    const recordMesgs = [0, 1300].map((t) => ({ timestamp: at(t), distance: t * 4 }));
    const sessionMesgs = [session({ sport, subSport, totalDistance: 5200 })];
    return activity(messages({ sessionMesgs, recordMesgs })).bestEfforts.map(
      (e) => `${e.sportGroup}/${e.category}`,
    );
  }

  test.each([
    ['running', 'indoorRunning'],
    ['running', 'virtualActivity'],
    ['running', 'street'],
    ['fitnessEquipment', 'treadmill'],
  ])('%s/%s gives running best efforts', (sport, subSport) => {
    expect(effortsOf(sport, subSport)).toEqual(
      expect.arrayContaining(['running/1k', 'running/5k', 'running/longest_run']),
    );
  });

  test('cycling/virtualActivity gives cycling, not running, best efforts', () => {
    const efforts = effortsOf('cycling', 'virtualActivity');
    expect(efforts).toContain('cycling/longest_ride');
    expect(efforts.some((e) => e.startsWith('running/'))).toBe(false);
  });

  test('walking/indoorWalking gives no running best efforts', () => {
    expect(effortsOf('walking', 'indoorWalking')).toEqual([]);
  });
});

describe('streams', () => {
  const SEMI = 2 ** 31 / 180;

  test('are column arrays with time in seconds since the start', () => {
    const records: FitMesg[] = [
      {
        timestamp: at(0),
        positionLat: Math.round(-31.95 * SEMI),
        positionLong: Math.round(115.85 * SEMI),
        distance: 0,
        altitude: 40.2,
        heartRate: 120,
        speed: 2.5,
        cadence: 80,
        temperature: 21,
      },
      { timestamp: at(5), heartRate: 121 },
    ];
    const s = activity(messages({ recordMesgs: records })).streams;
    expect(s.time).toEqual([0, 5]);
    expect(s.lat[0]).toBeCloseTo(-31.95, 7);
    expect(s.lon[0]).toBeCloseTo(115.85, 7);
    expect(s).toMatchObject({
      lat: [expect.any(Number), null],
      lon: [expect.any(Number), null],
      distance: [0, null],
      altitude: [40.2, null],
      heartRate: [120, 121],
      speed: [2.5, null],
      cadence: [80, null],
      temperature: [21, null],
    });
  });

  test('semicircles convert to degrees exactly as value * 180 / 2^31', () => {
    const records = [{ timestamp: at(0), positionLat: -381271466, positionLong: 1381965380 }];
    const s = activity(messages({ recordMesgs: records })).streams;
    expect(s.lat).toEqual([(-381271466 * 180) / 2 ** 31]);
    expect(s.lon).toEqual([(1381965380 * 180) / 2 ** 31]);
  });

  test('prefer enhanced speed and altitude', () => {
    const records = [
      { timestamp: at(0), speed: 1, enhancedSpeed: 1.5, altitude: 9, enhancedAltitude: 9.4 },
    ];
    const s = activity(messages({ recordMesgs: records })).streams;
    expect([s.speed, s.altitude]).toEqual([[1.5], [9.4]]);
  });

  test('a record without a timestamp is left out of every column', () => {
    const records = [
      { timestamp: at(0), heartRate: 100 },
      { heartRate: 999 },
      { timestamp: at(2), heartRate: 102 },
    ];
    const s = activity(messages({ recordMesgs: records })).streams;
    expect(s.time).toEqual([0, 2]);
    expect(s.heartRate).toEqual([100, 102]);
    expect(s.lat).toHaveLength(2);
  });

  test('no records give empty columns', () => {
    const s = activity(messages({ recordMesgs: [] })).streams;
    expect(Object.values(s).every((column) => column.length === 0)).toBe(true);
  });
});

describe('one session (design D1 step 1)', () => {
  test('gives one leg, index 0, with no multisport kind', () => {
    const all = legs(messages());
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ sessionIndex: 0, multisport: null });
  });
});

describe('several sessions: one activity per leg (design D1, D8, D9)', () => {
  // An open-water swim from 0 to 600 s, then a run from 600 to 1200 s, given run first.
  const swim = session({
    sport: 'swimming',
    subSport: 'openWater',
    totalDistance: 500,
    avgCadence: 30,
    totalCycles: 300,
    messageIndex: 0,
    firstLapIndex: 0,
    numLaps: 1,
  });
  const run = session({
    startTime: at(600),
    timestamp: at(1219),
    totalDistance: 1600,
    avgRunningCadence: 80,
    totalCycles: 800,
    messageIndex: 1,
    firstLapIndex: 1,
    numLaps: 1,
  });
  const lapAt = (start: number): FitMesg => ({ startTime: at(start), totalElapsedTime: 600 });
  const multi = (extra: Partial<DecodedMessages> = {}): DecodedMessages =>
    messages({
      sessionMesgs: [run, swim],
      lapMesgs: [lapAt(0), lapAt(600)],
      // Heart rates stay below zone 1, so no leg gets zones from its samples.
      recordMesgs: [0, 5, 600, 605, 1205].map((t, i) => ({ timestamp: at(t), heartRate: 50 + i })),
      ...extra,
    });

  test('gives one activity per session in start-time order, each with its own index', () => {
    const all = legs(multi());
    expect(all.map((a) => [a.sessionIndex, a.sport, a.startTimeUtc])).toEqual([
      [0, 'open_water', START_S],
      [1, 'running', START_S + 600],
    ]);
    expect(all.map((a) => a.distance)).toEqual([500, 1600]);
    expect(all.map((a) => a.multisport)).toEqual(['multisport', 'multisport']);
  });

  test('every leg shares the serial, product, time created and local-time offset', () => {
    const fileId = {
      type: 'activity',
      serialNumber: 42,
      garminProduct: 'fenix3Hr',
      timeCreated: at(-5),
    };
    for (const a of legs(multi({ fileIdMesgs: [fileId] }))) {
      expect(a).toMatchObject({
        deviceSerial: 42,
        deviceProduct: 'fenix3_hr',
        timeCreated: START_S - 5,
        utcOffsetS: 3 * HOUR,
        offsetEstimated: false,
      });
    }
  });

  test('a missing time_created falls back to the earliest session start on every leg', () => {
    const all = legs(multi({ fileIdMesgs: [{ type: 'activity', serialNumber: 42 }] }));
    expect(all.map((a) => a.timeCreated)).toEqual([START_S, START_S]);
  });

  test('without local time, each leg estimates its offset at its own start', () => {
    // London moves to summer time at 01:00 UTC on 29 March 2020.
    const early = session({ startTime: new Date('2020-03-29T00:30:00Z'), totalElapsedTime: 1800 });
    const late = session({ startTime: new Date('2020-03-29T01:30:00Z'), totalElapsedTime: 1800 });
    const all = legs(messages({ sessionMesgs: [early, late], activityMesgs: [] }), 'Europe/London');
    expect(all.map((a) => [a.utcOffsetS, a.offsetEstimated])).toEqual([
      [0, true],
      [HOUR, true],
    ]);
  });

  test('streams start at 0 on each leg and leave out records outside every leg', () => {
    const all = legs(multi());
    expect(all.map((a) => a.streams.time)).toEqual([
      [0, 5],
      [0, 5],
    ]);
    expect(all.map((a) => a.streams.heartRate)).toEqual([
      [50, 51],
      [52, 53],
    ]);
  });

  test('laps and foot rules are each leg’s own', () => {
    const all = legs(multi());
    expect(all.map((a) => a.laps.length)).toEqual([1, 1]);
    // Steps and doubled cadence for the run leg only, never the first leg's sport.
    expect(all.map((a) => [a.avgCadence, a.steps])).toEqual([
      [30, null],
      [160, 1600],
    ]);
  });

  test('each leg takes only its own session time_in_zone, never a lap’s or another leg’s', () => {
    const tiz = (referenceMesg: string, referenceIndex: number, z1: number): FitMesg => ({
      referenceMesg,
      referenceIndex,
      timeInHrZone: [0, z1, 0, 0, 0, 0],
    });
    const zoneSeconds = (input: DecodedMessages) =>
      legs(input).map((a) => a.hrZones?.zones.map((z) => z.seconds) ?? null);
    const own = multi({
      timeInZoneMesgs: [tiz('lap', 1, 7), tiz('session', 1, 9), tiz('session', 0, 4)],
    });
    expect(zoneSeconds(own)).toEqual([
      [4, 0, 0, 0, 0],
      [9, 0, 0, 0, 0],
    ]);
    // The run leg has no message of its own and no session zones: it computes them from its
    // own heart-rate samples (all below zone 1 here), never from the swim leg's message.
    const swimOnly = legs(multi({ timeInZoneMesgs: [tiz('lap', 1, 7), tiz('session', 0, 4)] }));
    expect(swimOnly.map((a) => a.hrZones?.source)).toEqual(['fit', 'computed']);
    expect(swimOnly[1]?.hrZones?.zones.map((z) => z.seconds)).toEqual([0, 0, 0, 0, 0]);
  });

  test('a leg with no start time makes the whole file damaged', () => {
    const noStart = session({ startTime: undefined });
    expect(reasonOf(normalise(multi({ sessionMesgs: [swim, noStart] }), 'UTC'))).toBe(
      'The activity has no start time.',
    );
  });
});

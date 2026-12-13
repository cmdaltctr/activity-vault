import { describe, expect, it } from 'vitest';
import type { Streams } from '../../../ipc/bindings/Streams';
import { buildHrZones } from './zones';

function emptyStreams(): Streams {
  return {
    time: [],
    distance: [],
    lat: [],
    lon: [],
    altitude: [],
    heartRate: [],
    speed: [],
    cadence: [],
    temperature: [],
  };
}

describe('buildHrZones', () => {
  it('extracts five zones from FIT timeInZoneMesgs preferring session reference', () => {
    const zones = buildHrZones(
      {
        timeInZoneMesgs: [
          { referenceMesg: 'lap', timeInHrZone: [1, 2, 3, 4, 5] },
          {
            referenceMesg: 'session',
            maxHeartRate: 200,
            hrZoneHighBoundary: [100, 120, 140, 160, 180, 200],
            timeInHrZone: [15, 100, 200, 300, 150, 50],
          },
        ],
      },
      { maxHeartRate: 185 },
      emptyStreams(),
    );

    expect(zones).toEqual({
      source: 'fit',
      maxHeartRate: 200,
      zones: [
        { zone: 1, minBpm: 100, maxBpm: 120, seconds: 100 },
        { zone: 2, minBpm: 120, maxBpm: 140, seconds: 200 },
        { zone: 3, minBpm: 140, maxBpm: 160, seconds: 300 },
        { zone: 4, minBpm: 160, maxBpm: 180, seconds: 150 },
        { zone: 5, minBpm: 180, maxBpm: null, seconds: 50 },
      ],
    });
  });

  it('falls back to computing zones from streams and caps long pause intervals at 10s', () => {
    const streams: Streams = {
      ...emptyStreams(),
      time: [0, 5, 10, 130, 135],
      heartRate: [110, 125, 145, 165, 185],
    };
    // With maxHeartRate = 200: Z1 100-120, Z2 120-140, Z3 140-160, Z4 160-180, Z5 180+
    const zones = buildHrZones(
      { zonesTargetMesgs: [{ maxHeartRate: 200 }] },
      { maxHeartRate: 185 },
      streams,
    );

    expect(zones?.source).toBe('computed');
    expect(zones?.maxHeartRate).toBe(200);
    // 0->5 (5s) at 125 => Z2; 5->10 (5s) at 145 => Z3; 10->130 (capped 10s) at 165 => Z4; 130->135 (5s) at 185 => Z5
    expect(zones?.zones.map((z) => z.seconds)).toEqual([0, 5, 5, 10, 5]);
  });

  it('returns null when neither FIT zones nor stream heart rates exist', () => {
    expect(buildHrZones({}, {}, emptyStreams())).toBeNull();
  });

  it('falls back to any time_in_zone message in a single-session file', () => {
    const zones = buildHrZones(
      { timeInZoneMesgs: [{ referenceMesg: 'lap', timeInHrZone: [1, 2, 3, 4, 5] }] },
      { timeInHrZone: [9, 9, 9, 9, 9] },
      emptyStreams(),
    );
    expect(zones?.source).toBe('fit');
    expect(zones?.zones.map((z) => z.seconds)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('buildHrZones for one leg of a multi-session file', () => {
  const seconds = (zones: ReturnType<typeof buildHrZones>) => zones?.zones.map((z) => z.seconds);
  const otherLegs = [
    { referenceMesg: 'session', referenceIndex: 0, timeInHrZone: [1, 1, 1, 1, 1] },
    { referenceMesg: 'lap', referenceIndex: 2, timeInHrZone: [2, 2, 2, 2, 2] },
    { referenceMesg: 'session', referenceIndex: 3, timeInHrZone: [3, 3, 3, 3, 3] },
  ];

  it('takes the session time_in_zone message whose referenceIndex is the leg’s', () => {
    const own = { referenceMesg: 'session', referenceIndex: 2, timeInHrZone: [0, 5, 6, 7, 8, 9] };
    const zones = buildHrZones(
      { timeInZoneMesgs: [...otherLegs, own] },
      { timeInHrZone: [4, 4, 4, 4, 4] },
      emptyStreams(),
      2,
    );
    expect(zones?.source).toBe('fit');
    expect(seconds(zones)).toEqual([5, 6, 7, 8, 9]);
  });

  it('accepts the numeric session reference', () => {
    const own = { referenceMesg: 18, referenceIndex: 2, timeInHrZone: [5, 6, 7, 8, 9] };
    const zones = buildHrZones({ timeInZoneMesgs: [own] }, {}, emptyStreams(), 2);
    expect(seconds(zones)).toEqual([5, 6, 7, 8, 9]);
  });

  it('skips its own message when it has no zone times', () => {
    const own = { referenceMesg: 'session', referenceIndex: 2 };
    const later = { referenceMesg: 'session', referenceIndex: 2, timeInHrZone: [5, 6, 7, 8, 9] };
    const zones = buildHrZones({ timeInZoneMesgs: [own, later] }, {}, emptyStreams(), 2);
    expect(seconds(zones)).toEqual([5, 6, 7, 8, 9]);
  });

  it('then takes its own session timeInHrZone, never another leg’s or a lap’s message', () => {
    const zones = buildHrZones(
      { timeInZoneMesgs: otherLegs },
      { timeInHrZone: [4, 4, 4, 4, 4] },
      emptyStreams(),
      2,
    );
    expect(zones?.source).toBe('fit');
    expect(seconds(zones)).toEqual([4, 4, 4, 4, 4]);
  });

  it('then computes zones from its own samples', () => {
    const streams: Streams = { ...emptyStreams(), time: [0, 5], heartRate: [125, 125] };
    const zones = buildHrZones(
      { timeInZoneMesgs: otherLegs, zonesTargetMesgs: [{ maxHeartRate: 200 }] },
      {},
      streams,
      2,
    );
    expect(zones?.source).toBe('computed');
    expect(seconds(zones)).toEqual([0, 5, 0, 0, 0]);
  });

  it('gives no zones when the leg has none of its own', () => {
    expect(buildHrZones({ timeInZoneMesgs: otherLegs }, {}, emptyStreams(), 2)).toBeNull();
  });
});

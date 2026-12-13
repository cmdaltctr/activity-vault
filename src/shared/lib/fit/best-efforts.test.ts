import { describe, expect, it } from 'vitest';
import type { Streams } from '../../../ipc/bindings/Streams';
import { buildBestEfforts, fastestSegmentSeconds } from './best-efforts';

function streamsFrom(pairs: readonly [number, number][]): Streams {
  return {
    time: pairs.map(([t]) => t),
    distance: pairs.map(([, d]) => d),
    lat: pairs.map(() => null),
    lon: pairs.map(() => null),
    altitude: pairs.map(() => null),
    heartRate: pairs.map(() => null),
    speed: pairs.map(() => null),
    cadence: pairs.map(() => null),
    temperature: pairs.map(() => null),
  };
}

describe('fastestSegmentSeconds', () => {
  it('finds the fastest middle segment with trailing-edge linear interpolation', () => {
    // 0..100s slow (2 m/s = 200m), 100..350s fast (4 m/s = 1000m -> total 1200m), 350..450s slow (2 m/s -> 1400m)
    const points = [
      { time: 0, distance: 0 },
      { time: 100, distance: 200 },
      { time: 300, distance: 1000 },
      { time: 400, distance: 1400 },
      { time: 500, distance: 1600 },
    ];
    // Fast segment from 200m to 1200m is 1000m at 4 m/s = 250s (interpolated mid-way between 1000m@300s and 1400m@400s).
    const fastest = fastestSegmentSeconds(points, 1000);
    expect(fastest).toBeCloseTo(250, 5);
  });

  it('returns null when total distance is shorter than target', () => {
    const points = [
      { time: 0, distance: 0 },
      { time: 200, distance: 999 },
    ];
    expect(fastestSegmentSeconds(points, 1000)).toBeNull();
  });
});

describe('buildBestEfforts', () => {
  it('produces canonical running distance efforts plus longest_run', () => {
    const streams = streamsFrom([
      [0, 0],
      [250, 1000],
      [410, 1640],
      [1300, 5200],
    ]);
    const efforts = buildBestEfforts({
      fitSport: 'running',
      sport: 'running',
      subSport: null,
      distance: 5200,
      duration: 1300,
      ascent: 45,
      poolLength: null,
      laps: [],
      streams,
    });
    const byCat = new Map(efforts.map((e) => [e.category, e]));
    expect(byCat.get('1k')?.value).toBeCloseTo(250, 4);
    expect(byCat.get('1mi')?.value).toBeLessThan(410);
    expect(byCat.get('5k')?.value).toBeCloseTo(1250, 4);
    expect(byCat.has('10k')).toBe(false);
    expect(byCat.get('longest_run')?.value).toBe(5200);
  });

  it('produces cycling longest_ride and biggest_climb', () => {
    const efforts = buildBestEfforts({
      fitSport: 'cycling',
      sport: 'cycling',
      subSport: null,
      distance: 45000,
      duration: 5400,
      ascent: 920,
      poolLength: null,
      laps: [],
      streams: streamsFrom([
        [0, 0],
        [5400, 45000],
      ]),
    });
    const cats = efforts.map((e) => e.category);
    expect(cats).toContain('40k');
    expect(cats).toContain('longest_ride');
    expect(cats).toContain('biggest_climb');
  });

  it('uses lap distances for pool swims without distance streams and extracts strength session', () => {
    const swim = buildBestEfforts({
      fitSport: 'swimming',
      sport: 'lap_swimming',
      subSport: 'lap_swimming',
      distance: 400,
      duration: 480,
      ascent: null,
      poolLength: 25,
      laps: [
        {
          startTimeUtc: 100,
          elapsedTime: 120,
          movingTime: 120,
          timerTime: 120,
          distance: 100,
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
        },
        {
          startTimeUtc: 220,
          elapsedTime: 360,
          movingTime: 360,
          timerTime: 360,
          distance: 300,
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
        },
      ],
      streams: streamsFrom([]),
    });
    expect(swim.find((e) => e.category === '100m')?.value).toBe(120);
    expect(swim.find((e) => e.category === '400m')?.value).toBe(480);
    expect(swim.find((e) => e.category === 'longest_swim')?.value).toBe(400);

    const strength = buildBestEfforts({
      fitSport: 'training',
      sport: 'strength_training',
      subSport: 'strength_training',
      distance: null,
      duration: 2700,
      ascent: null,
      poolLength: null,
      laps: [],
      streams: streamsFrom([]),
    });
    expect(strength).toEqual([
      {
        sportGroup: 'strength',
        category: 'longest_session',
        durationS: 2700,
        distanceM: null,
        value: 2700,
      },
    ]);
  });

  it('decides running and cycling from the FIT sport, not the grouping key', () => {
    const input = (fitSport: string, key: string) => ({
      fitSport,
      sport: key,
      subSport: key,
      distance: 1200,
      duration: 300,
      ascent: null,
      poolLength: null,
      laps: [],
      streams: streamsFrom([
        [0, 0],
        [300, 1200],
      ]),
    });
    const groups = (fitSport: string, key: string) =>
      new Set(buildBestEfforts(input(fitSport, key)).map((e) => e.sportGroup));
    expect(groups('running', 'indoor_running')).toEqual(new Set(['running']));
    expect(groups('running', 'virtual_activity')).toEqual(new Set(['running']));
    expect(groups('fitness_equipment', 'treadmill')).toEqual(new Set(['running']));
    expect(groups('cycling', 'virtual_activity')).toEqual(new Set(['cycling']));
    expect(groups('walking', 'indoor_walking')).toEqual(new Set());
    expect(groups('cycling', 'track')).toEqual(new Set(['cycling']));
  });
});

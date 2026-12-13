import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, test } from 'vitest';

import {
  courseInputFromSavedRoute,
  encodeCourse,
  MAX_COURSE_POINTS,
  ROUTE_SPEED_MPS,
  thinCoursePoints,
  type CoursePointInput,
  type SavedRouteForCourse,
} from './course';

function makeTrack(count: number): CoursePointInput[] {
  return Array.from({ length: count }, (_, i) => ({
    timeS: i * 5,
    distanceM: i * 12.5,
    lat: 55.94 + i * 0.0001,
    lon: -3.16 + i * 0.00015,
    altitudeM: 50 + Math.sin(i / 20) * 30,
  }));
}

describe('thinCoursePoints', () => {
  test('picks evenly spaced indices and a two-point budget keeps only the ends', () => {
    const track = makeTrack(10);
    expect(thinCoursePoints(track, 4)).toEqual([track[0], track[3], track[6], track[9]]);
    expect(thinCoursePoints(track, 2)).toEqual([track[0], track[9]]);
  });

  test('keeps every point up to 1000 and thins longer routes preserving first and last (D3)', () => {
    const short = makeTrack(12);
    expect(thinCoursePoints(short)).toEqual(short);
    expect(thinCoursePoints(short, 1)).toEqual(short);

    const exact = makeTrack(MAX_COURSE_POINTS);
    expect(thinCoursePoints(exact)).toHaveLength(MAX_COURSE_POINTS);

    const long = makeTrack(2500);
    const thinned = thinCoursePoints(long);
    expect(thinned).toHaveLength(MAX_COURSE_POINTS);
    expect(thinned[0]).toEqual(long[0]);
    expect(thinned.at(-1)).toEqual(long.at(-1));
    for (let i = 1; i < thinned.length; i += 1) {
      const prev = thinned[i - 1]?.distanceM ?? 0;
      const curr = thinned[i]?.distanceM ?? 0;
      expect(curr).toBeGreaterThanOrEqual(prev);
    }
  });
});

describe('encodeCourse round trip (spec "Course files are valid")', () => {
  test('encodes course that decodes with zero errors and matching thinned points', () => {
    const raw = makeTrack(1500);
    const expectedThinned = thinCoursePoints(raw);
    const totalDist = raw.at(-1)?.distanceM ?? 0;
    const totalTime = raw.at(-1)?.timeS ?? 0;
    const bytes = encodeCourse({
      name: 'Arthurs Seat',
      sport: 'walking',
      startTimeUtc: 1_700_000_000,
      totalDistanceM: totalDist,
      totalTimeS: totalTime,
      points: raw,
    });

    const stream = Stream.fromByteArray(bytes);
    expect(Decoder.isFIT(stream)).toBe(true);
    const decoder = new Decoder(stream);
    expect(decoder.checkIntegrity()).toBe(true);
    const { messages, errors } = decoder.read() as {
      messages: {
        fileIdMesgs?: Array<{ type?: string; manufacturer?: string }>;
        courseMesgs?: Array<{ name?: string; sport?: string }>;
        lapMesgs?: Array<{
          totalDistance?: number;
          totalElapsedTime?: number;
          startPositionLat?: number;
          startPositionLong?: number;
          endPositionLat?: number;
          endPositionLong?: number;
        }>;
        eventMesgs?: Array<{ event?: string; eventType?: string }>;
        recordMesgs?: Array<{
          distance?: number;
          positionLat?: number;
          positionLong?: number;
          altitude?: number;
        }>;
      };
      errors: unknown[];
    };

    expect(errors).toEqual([]);
    expect(messages.fileIdMesgs?.[0]?.type).toBe('course');
    expect(messages.fileIdMesgs?.[0]?.manufacturer).toBe('garmin');
    expect(messages.courseMesgs?.[0]?.name).toBe('Arthurs Seat');
    expect(messages.courseMesgs?.[0]?.sport).toBe('walking');
    expect(messages.lapMesgs).toHaveLength(1);
    expect(messages.lapMesgs?.[0]?.totalDistance).toBeCloseTo(totalDist, 1);
    expect(messages.lapMesgs?.[0]?.totalElapsedTime).toBeCloseTo(totalTime, 1);
    expect(messages.lapMesgs?.[0]?.startPositionLat).toBeDefined();
    expect(messages.lapMesgs?.[0]?.startPositionLong).toBeDefined();
    expect(messages.lapMesgs?.[0]?.endPositionLat).toBeDefined();
    expect(messages.lapMesgs?.[0]?.endPositionLong).toBeDefined();

    expect(messages.eventMesgs?.map((e) => `${String(e.event)}:${String(e.eventType)}`)).toEqual([
      'timer:start',
      'timer:stopAll',
    ]);

    const records = messages.recordMesgs ?? [];
    expect(records).toHaveLength(expectedThinned.length);
    const firstPoint = expectedThinned[0];
    expect(firstPoint).toBeDefined();
    const firstDecodedDeg = ((records[0]?.positionLat ?? 0) * 180) / 2 ** 31;
    expect(firstDecodedDeg).toBeCloseTo(firstPoint?.lat ?? 0, 4);
    const firstDecodedLon = ((records[0]?.positionLong ?? 0) * 180) / 2 ** 31;
    expect(firstDecodedLon).toBeCloseTo(firstPoint?.lon ?? 0, 4);
    expect(records[0]?.altitude).toBeCloseTo(firstPoint?.altitudeM ?? 0, 1);
    for (let i = 1; i < records.length; i += 1) {
      expect(records[i]?.distance ?? 0).toBeGreaterThanOrEqual(records[i - 1]?.distance ?? 0);
    }
  });

  test('maps known and unknown sports and fills fallback distance', () => {
    for (const [inputSport, fit] of [
      ['running', 'running'],
      ['hiking', 'hiking'],
      ['cycling', 'cycling'],
      ['swimming', 'swimming'],
      ['lap_swimming', 'swimming'],
      ['open_water_swimming', 'swimming'],
      ['yoga', 'generic'],
    ] as const) {
      const bytes = encodeCourse({
        name: 'Quick loop',
        sport: inputSport,
        startTimeUtc: 1_700_000_000,
        totalDistanceM: null,
        totalTimeS: 60,
        points: [
          { timeS: 0, distanceM: null, lat: 55.94, lon: -3.16, altitudeM: null },
          { timeS: 60, distanceM: 250, lat: 55.941, lon: -3.161, altitudeM: null },
        ],
      });
      const { messages, errors } = new Decoder(Stream.fromByteArray(bytes)).read() as {
        messages: {
          courseMesgs?: Array<{ sport?: string }>;
          lapMesgs?: Array<{ totalDistance?: number }>;
          recordMesgs?: Array<{ distance?: number; altitude?: number }>;
        };
        errors: unknown[];
      };
      expect(errors).toEqual([]);
      expect(messages.courseMesgs?.[0]?.sport).toBe(fit);
      expect(messages.lapMesgs?.[0]?.totalDistance).toBeCloseTo(250, 1);
      expect(messages.recordMesgs?.[0]?.distance).toBe(0);
      expect(messages.recordMesgs?.[0]?.altitude).toBeUndefined();
    }
  });

  test('rejects invalid course name and empty GPS points before encoding', () => {
    expect(() =>
      encodeCourse({
        name: 'Too Long Name For Watch',
        sport: 'running',
        startTimeUtc: 1_700_000_000,
        totalDistanceM: 1000,
        totalTimeS: 300,
        points: makeTrack(5),
      }),
    ).toThrow(/15 characters/);

    expect(() =>
      encodeCourse({
        name: 'Empty Track',
        sport: 'running',
        startTimeUtc: 1_700_000_000,
        totalDistanceM: null,
        totalTimeS: 0,
        points: [],
      }),
    ).toThrow(/no GPS positions/);
  });
});

function makeRoute(count: number, sport: SavedRouteForCourse['sport']): SavedRouteForCourse {
  return {
    name: 'Dense ride',
    sport,
    distanceM: (count - 1) * 1,
    points: Array.from({ length: count }, (_, i) => ({
      lat: 55.94 + i * 0.00001,
      lon: -3.16 + i * 0.00001,
      altitudeM: i % 2 === 0 ? 40 : null,
      distanceM: i,
    })),
  };
}

describe('courseInputFromSavedRoute (design D4)', () => {
  test('thins dense cycling tracks first, keeps the ends and gives strictly rising whole seconds', () => {
    const route = makeRoute(3000, 'cycling');
    const input = courseInputFromSavedRoute(route, 'Dense ride', 1_700_000_000);

    expect(input.points.length).toBeLessThanOrEqual(MAX_COURSE_POINTS);
    expect(input.points).toHaveLength(MAX_COURSE_POINTS);
    expect(input.points[0]?.lat).toBe(route.points[0]?.lat);
    expect(input.points.at(-1)?.lat).toBe(route.points.at(-1)?.lat);
    expect(input.points.at(-1)?.distanceM).toBe(2999);
    expect(input.points[0]?.timeS).toBe(0);
    for (let i = 1; i < input.points.length; i += 1) {
      const prev = input.points[i - 1]?.timeS ?? 0;
      const curr = input.points[i]?.timeS ?? 0;
      expect(Number.isInteger(curr)).toBe(true);
      expect(curr).toBeGreaterThan(prev);
    }
    expect(input.totalTimeS).toBe(input.points.at(-1)?.timeS);
    expect(input.totalDistanceM).toBe(2999);
    expect(input.startTimeUtc).toBe(1_700_000_000);
    expect(input.sport).toBe('cycling');
  });

  test('uses each sport speed once the distance outpaces the one-second floor', () => {
    for (const sport of Object.keys(ROUTE_SPEED_MPS)) {
      const route: SavedRouteForCourse = {
        name: 'Spaced',
        sport,
        distanceM: 1000,
        points: [
          { lat: 55.94, lon: -3.16, altitudeM: null, distanceM: 0 },
          { lat: 55.95, lon: -3.17, altitudeM: null, distanceM: 1000 },
        ],
      };
      const input = courseInputFromSavedRoute(route, 'Spaced', 1_700_000_000);
      expect(input.points.map((p) => p.timeS)).toEqual([
        0,
        Math.round(1000 / ROUTE_SPEED_MPS[sport as keyof typeof ROUTE_SPEED_MPS]),
      ]);
    }
  });

  test('an unknown route sport uses the generic speed, not an inherited object key', () => {
    for (const sport of ['kayaking', 'constructor', 'toString']) {
      const route: SavedRouteForCourse = {
        name: 'Odd',
        sport,
        distanceM: 1000,
        points: [
          { lat: 55.94, lon: -3.16, altitudeM: null, distanceM: 0 },
          { lat: 55.95, lon: -3.17, altitudeM: null, distanceM: 1000 },
        ],
      };
      const input = courseInputFromSavedRoute(route, 'Odd', 1_700_000_000);
      expect(input.points.map((p) => p.timeS)).toEqual([
        0,
        Math.round(1000 / ROUTE_SPEED_MPS.generic),
      ]);
    }
  });

  test('defaults the name to the route name and the start to now', () => {
    const before = Math.floor(Date.now() / 1000);
    const input = courseInputFromSavedRoute(makeRoute(3, 'walking'));
    expect(input.name).toBe('Dense ride');
    expect(input.startTimeUtc).toBeGreaterThanOrEqual(before);
    expect(input.startTimeUtc).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  test('round-trips through the encoder and the FIT decoder with zero errors', () => {
    const route = makeRoute(3000, 'cycling');
    const bytes = encodeCourse(courseInputFromSavedRoute(route, 'Dense ride', 1_700_000_000));
    const decoder = new Decoder(Stream.fromByteArray(bytes));
    expect(decoder.checkIntegrity()).toBe(true);
    const { messages, errors } = decoder.read() as {
      messages: {
        courseMesgs?: Array<{ name?: string; sport?: string }>;
        lapMesgs?: Array<{ totalDistance?: number }>;
        recordMesgs?: Array<{ timestamp?: Date; distance?: number; altitude?: number }>;
      };
      errors: unknown[];
    };

    expect(errors).toEqual([]);
    expect(messages.courseMesgs?.[0]?.name).toBe('Dense ride');
    expect(messages.courseMesgs?.[0]?.sport).toBe('cycling');
    expect(messages.lapMesgs?.[0]?.totalDistance).toBeCloseTo(2999, 1);
    const records = messages.recordMesgs ?? [];
    expect(records).toHaveLength(MAX_COURSE_POINTS);
    expect(records.some((r) => r.altitude === undefined)).toBe(true);
    expect(records.some((r) => r.altitude !== undefined)).toBe(true);
    for (let i = 1; i < records.length; i += 1) {
      expect(records[i]?.timestamp?.getTime() ?? 0).toBeGreaterThan(
        records[i - 1]?.timestamp?.getTime() ?? 0,
      );
      expect(records[i]?.distance ?? 0).toBeGreaterThan(records[i - 1]?.distance ?? 0);
    }
  });
});

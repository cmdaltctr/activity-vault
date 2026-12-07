import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, test } from 'vitest';

import { encodeCourse, MAX_COURSE_POINTS, thinCoursePoints, type CoursePointInput } from './course';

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
      ['lap_swimming', 'swimming'],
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

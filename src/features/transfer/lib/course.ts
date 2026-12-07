// Course FIT encoder and 1,000-point route thinner (task 5.1, design D3).
import { Encoder, Profile } from '@garmin/fitsdk';

import { validateWatchName } from './name';

export const MAX_COURSE_POINTS = 1000;

export interface CoursePointInput {
  timeS: number;
  distanceM: number | null;
  lat: number;
  lon: number;
  altitudeM: number | null;
}

interface CourseInput {
  name: string;
  sport: string;
  startTimeUtc: number;
  totalDistanceM: number | null;
  totalTimeS: number;
  points: CoursePointInput[];
}

function semicircles(degrees: number): number {
  return Math.round((degrees * 2 ** 31) / 180);
}

function fitSport(key: string): string {
  switch (key) {
    case 'running':
    case 'cycling':
    case 'walking':
    case 'hiking':
    case 'swimming':
      return key;
    case 'lap_swimming':
    case 'open_water_swimming':
      return 'swimming';
    default:
      return 'generic';
  }
}

/**
 * Thins `points` to at most `maxPoints`, preserving index 0 and the final point (D3).
 */
export function thinCoursePoints(
  points: CoursePointInput[],
  maxPoints: number = MAX_COURSE_POINTS,
): CoursePointInput[] {
  if (points.length <= maxPoints || maxPoints < 2) {
    return points.slice();
  }
  const out: CoursePointInput[] = [];
  const lastIdx = points.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? lastIdx : Math.round((i * lastIdx) / (maxPoints - 1));
    const pt = points[idx];
    if (pt !== undefined) out.push(pt);
  }
  return out;
}

function writeMesg(encoder: Encoder, mesgNum: number, fields: Record<string, unknown>): void {
  encoder.onMesg(mesgNum, fields);
}

/**
 * Encodes an activity's thinned GPS track into a Garmin course FIT file (type 6, D3).
 * Message order: file_id, course, lap, event(timer start), records, event(timer stopAll).
 */
export function encodeCourse(input: CourseInput): Uint8Array {
  const checked = validateWatchName(input.name);
  if (!checked.ok) throw new Error(checked.reason);
  const pts = thinCoursePoints(input.points, MAX_COURSE_POINTS);
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first === undefined || last === undefined) {
    throw new Error('This activity has no GPS positions to send as a course.');
  }

  const startDate = new Date(input.startTimeUtc * 1000);
  const startTime = new Date((input.startTimeUtc + first.timeS) * 1000);
  const endTime = new Date((input.startTimeUtc + Math.max(last.timeS, input.totalTimeS)) * 1000);
  const totalDistance = input.totalDistanceM ?? last.distanceM ?? 0;
  const totalElapsed = Math.max(input.totalTimeS, last.timeS - first.timeS, 0);

  const encoder = new Encoder();
  const { MesgNum } = Profile;
  const fileIdMesg = MesgNum.FILE_ID ?? 0;
  const lapMesg = MesgNum.LAP ?? 19;
  const recordMesg = MesgNum.RECORD ?? 20;
  const eventMesg = MesgNum.EVENT ?? 21;
  const courseMesg = MesgNum.COURSE ?? 31;

  writeMesg(encoder, fileIdMesg, {
    type: 'course',
    manufacturer: 'garmin',
    product: 1,
    serialNumber: input.startTimeUtc >>> 0 || 1,
    timeCreated: startDate,
  });

  writeMesg(encoder, courseMesg, {
    name: checked.value,
    sport: fitSport(input.sport),
  });

  writeMesg(encoder, lapMesg, {
    timestamp: endTime,
    startTime,
    startPositionLat: semicircles(first.lat),
    startPositionLong: semicircles(first.lon),
    endPositionLat: semicircles(last.lat),
    endPositionLong: semicircles(last.lon),
    totalElapsedTime: totalElapsed,
    totalTimerTime: totalElapsed,
    totalDistance,
  });

  writeMesg(encoder, eventMesg, {
    timestamp: startTime,
    event: 'timer',
    eventType: 'start',
    eventGroup: 0,
  });

  let maxDist = 0;
  for (const pt of pts) {
    if (pt.distanceM !== null) {
      maxDist = Math.max(maxDist, pt.distanceM);
    }
    const rec: Record<string, unknown> = {
      timestamp: new Date((input.startTimeUtc + pt.timeS) * 1000),
      positionLat: semicircles(pt.lat),
      positionLong: semicircles(pt.lon),
      distance: maxDist,
    };
    if (pt.altitudeM !== null) {
      rec.altitude = pt.altitudeM;
    }
    writeMesg(encoder, recordMesg, rec);
  }

  writeMesg(encoder, eventMesg, {
    timestamp: endTime,
    event: 'timer',
    eventType: 'stopAll',
    eventGroup: 0,
  });

  return encoder.close();
}

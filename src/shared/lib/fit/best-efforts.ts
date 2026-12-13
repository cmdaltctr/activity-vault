// Pure sliding-window best-effort extraction for personal records (ADR-014).
import type { ActivityEffort } from '../../../ipc/bindings/ActivityEffort';
import type { Lap } from '../../../ipc/bindings/Lap';
import type { Streams } from '../../../ipc/bindings/Streams';
import { isRunSport } from './sport';

interface DistancePoint {
  time: number;
  distance: number;
}

interface EffortInput {
  /** The FIT sport (`fitSportName`): decides running and cycling, which the key can hide. */
  fitSport: string;
  /** The grouping key from `sportNames`. */
  sport: string;
  subSport: string | null;
  distance: number | null;
  duration: number | null;
  ascent: number | null;
  poolLength: number | null;
  laps: readonly Lap[];
  streams: Streams;
}

const CYCLING_SPORTS = new Set([
  'cycling',
  'road',
  'mountain',
  'gravel_cycling',
  'indoor_cycling',
  'cyclocross',
  'bmx',
  'track_cycling',
  'hand_cycling',
  'e_bike_fitness',
]);

const RUNNING_DISTANCES: readonly { category: string; meters: number }[] = [
  { category: '1k', meters: 1000 },
  { category: '1mi', meters: 1609.344 },
  { category: '5k', meters: 5000 },
  { category: '10k', meters: 10000 },
  { category: 'half_marathon', meters: 21097.5 },
  { category: 'marathon', meters: 42195 },
];

const SWIM_DISTANCES: readonly { category: string; meters: number }[] = [
  { category: '100m', meters: 100 },
  { category: '400m', meters: 400 },
  { category: '750m', meters: 750 },
  { category: '1000m', meters: 1000 },
  { category: '1500m', meters: 1500 },
];

function validFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Builds monotonic (time, distance) points from streams, skipping gaps and backward glitches. */
function streamPoints(streams: Streams): DistancePoint[] {
  const points: DistancePoint[] = [];
  let maxDist = -Infinity;
  let lastTime = -Infinity;
  for (let i = 0; i < streams.time.length; i += 1) {
    const time = streams.time[i];
    const dist = streams.distance[i];
    if (!validFinite(time) || !validFinite(dist) || dist < 0) continue;
    if (time <= lastTime || dist < maxDist) continue;
    points.push({ time, distance: dist });
    lastTime = time;
    maxDist = dist;
  }
  return points;
}

/** Builds cumulative (time, distance) points from laps for pool swims without distance streams. */
function lapPoints(laps: readonly Lap[]): DistancePoint[] {
  const points: DistancePoint[] = [{ time: 0, distance: 0 }];
  let cumTime = 0;
  let cumDist = 0;
  for (const lap of laps) {
    const dur = lap.timerTime ?? lap.movingTime ?? lap.elapsedTime;
    const dist = lap.distance;
    if (dur === null || dur <= 0 || dist === null || dist < 0) continue;
    cumTime += dur;
    cumDist += dist;
    points.push({ time: cumTime, distance: cumDist });
  }
  return points.length >= 2 ? points : [];
}

function interpolateTime(a: DistancePoint, b: DistancePoint, targetDist: number): number {
  const span = b.distance - a.distance;
  if (span <= 0) return a.time;
  return a.time + ((targetDist - a.distance) / span) * (b.time - a.time);
}

function advanceRight(points: readonly DistancePoint[], start: number, needed: number): number {
  let right = start;
  while (right < points.length && (points[right]?.distance ?? 0) < needed) right += 1;
  return right;
}

function advanceLeft(
  points: readonly DistancePoint[],
  start: number,
  endIdx: number,
  targetStart: number,
): number {
  let left = start;
  while (left + 1 < endIdx && (points[left + 1]?.distance ?? Infinity) <= targetStart) left += 1;
  return left;
}

function minPositive(best: number, candidate: number): number {
  return candidate > 0 && candidate < best ? candidate : best;
}

function bestTrailingScan(points: readonly DistancePoint[], targetMeters: number): number {
  let best = Infinity;
  let right = 1;
  for (let left = 0; left < points.length - 1; left += 1) {
    const start = points[left];
    if (start === undefined) break;
    const needed = start.distance + targetMeters;
    right = advanceRight(points, Math.max(right, left + 1), needed);
    const end = points[right];
    const prev = points[right - 1];
    if (end === undefined || prev === undefined) break;
    best = minPositive(best, interpolateTime(prev, end, needed) - start.time);
  }
  return best;
}

function bestLeadingScan(points: readonly DistancePoint[], targetMeters: number): number {
  let best = Infinity;
  const firstDist = points[0]?.distance ?? 0;
  let left = 0;
  for (let endIdx = 1; endIdx < points.length; endIdx += 1) {
    const end = points[endIdx];
    if (end === undefined) break;
    const targetStart = end.distance - targetMeters;
    if (targetStart < firstDist) continue;
    left = advanceLeft(points, left, endIdx, targetStart);
    const start = points[left];
    const next = points[left + 1];
    if (start !== undefined && next !== undefined) {
      best = minPositive(best, end.time - interpolateTime(start, next, targetStart));
    }
  }
  return best;
}

/**
 * Finds the shortest continuous duration in seconds covering `targetMeters` over monotonic
 * `(time, distance)` points using a linear-interpolated two-pointer sliding window.
 */
export function fastestSegmentSeconds(
  points: readonly DistancePoint[],
  targetMeters: number,
): number | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length < 2 || targetMeters <= 0 || first === undefined || last === undefined) {
    return null;
  }
  if (last.distance - first.distance < targetMeters) return null;
  const best = Math.min(
    bestTrailingScan(points, targetMeters),
    bestLeadingScan(points, targetMeters),
  );
  return Number.isFinite(best) ? best : null;
}

function isPoolSwim(sport: string, subSport: string | null, poolLength: number | null): boolean {
  return (
    sport === 'lap_swimming' ||
    subSport === 'lap_swimming' ||
    (sport === 'swimming' && poolLength !== null)
  );
}

function isCycling(fitSport: string, sport: string): boolean {
  return fitSport === 'cycling' || CYCLING_SPORTS.has(sport) || sport.includes('cycling');
}

function classifySportGroup({
  fitSport,
  sport,
  subSport,
  poolLength,
}: EffortInput): 'running' | 'cycling' | 'pool_swimming' | 'strength' | null {
  if (isPoolSwim(sport, subSport, poolLength)) return 'pool_swimming';
  if (sport === 'strength_training' || subSport === 'strength_training') return 'strength';
  if (isRunSport(fitSport, subSport)) return 'running';
  if (isCycling(fitSport, sport)) return 'cycling';
  return null;
}

function addTimedEfforts(
  out: ActivityEffort[],
  sportGroup: string,
  points: readonly DistancePoint[],
  targets: readonly { category: string; meters: number }[],
): void {
  for (const { category, meters } of targets) {
    const seconds = fastestSegmentSeconds(points, meters);
    if (seconds !== null) {
      out.push({ sportGroup, category, durationS: seconds, distanceM: meters, value: seconds });
    }
  }
}

function addDistanceEffort(
  out: ActivityEffort[],
  sportGroup: string,
  category: string,
  input: EffortInput,
): void {
  if (input.distance !== null && input.distance > 0) {
    out.push({
      sportGroup,
      category,
      durationS: input.duration,
      distanceM: input.distance,
      value: input.distance,
    });
  }
}

function cyclingEfforts(points: readonly DistancePoint[], input: EffortInput): ActivityEffort[] {
  const efforts: ActivityEffort[] = [];
  addTimedEfforts(efforts, 'cycling', points, [{ category: '40k', meters: 40000 }]);
  addDistanceEffort(efforts, 'cycling', 'longest_ride', input);
  if (input.ascent !== null && input.ascent > 0) {
    efforts.push({
      sportGroup: 'cycling',
      category: 'biggest_climb',
      durationS: null,
      distanceM: null,
      value: input.ascent,
    });
  }
  return efforts;
}

/** Extracts personal-record candidate efforts for one normalised activity. */
export function buildBestEfforts(input: EffortInput): ActivityEffort[] {
  const group = classifySportGroup(input);
  if (group === null) return [];
  const points = streamPoints(input.streams);
  if (group === 'running') {
    const efforts: ActivityEffort[] = [];
    addTimedEfforts(efforts, group, points, RUNNING_DISTANCES);
    addDistanceEffort(efforts, group, 'longest_run', input);
    return efforts;
  }
  if (group === 'cycling') return cyclingEfforts(points, input);
  if (group === 'pool_swimming') {
    const efforts: ActivityEffort[] = [];
    const swimPoints = points.length >= 2 ? points : lapPoints(input.laps);
    addTimedEfforts(efforts, group, swimPoints, SWIM_DISTANCES);
    addDistanceEffort(efforts, group, 'longest_swim', input);
    return efforts;
  }
  if (input.duration !== null && input.duration > 0) {
    return [
      {
        sportGroup: 'strength',
        category: 'longest_session',
        durationS: input.duration,
        distanceM: null,
        value: input.duration,
      },
    ];
  }
  return [];
}

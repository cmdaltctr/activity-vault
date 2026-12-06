// Lap messages to lap summaries (contract: vault-core domain/activity.rs, `Lap`).
import type { Lap } from '../../../ipc/bindings/Lap';
import { dateToUnixSeconds } from './time';
import { FitDataError, numberOrNull, type FitMesg } from './types';

/**
 * One lap summary. The FIT lap start and end positions are dropped: positions live only in
 * the streams. A lap distance of 0 stays 0 (a rest lap).
 *
 * Throws a FitDataError when the lap has no start time.
 */
function toLap(lap: FitMesg): Lap {
  const startTimeUtc = dateToUnixSeconds(lap.startTime);
  if (startTimeUtc === null) throw new FitDataError('A lap in the file has no start time.');
  return {
    startTimeUtc,
    elapsedTime: numberOrNull(lap.totalElapsedTime),
    movingTime: numberOrNull(lap.totalMovingTime) ?? numberOrNull(lap.totalTimerTime),
    distance: numberOrNull(lap.totalDistance),
    avgSpeed: numberOrNull(lap.enhancedAvgSpeed) ?? numberOrNull(lap.avgSpeed),
    maxSpeed: numberOrNull(lap.enhancedMaxSpeed) ?? numberOrNull(lap.maxSpeed),
    avgHeartRate: numberOrNull(lap.avgHeartRate),
    maxHeartRate: numberOrNull(lap.maxHeartRate),
    ascent: numberOrNull(lap.totalAscent),
    descent: numberOrNull(lap.totalDescent),
    calories: numberOrNull(lap.totalCalories),
  };
}

/** Laps in file order; an empty list when the file has none. */
export function buildLaps(laps: readonly FitMesg[]): Lap[] {
  return laps.map(toLap);
}

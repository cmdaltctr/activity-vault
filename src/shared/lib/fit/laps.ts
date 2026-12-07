// Lap messages to lap summaries (contract: vault-core domain/activity.rs, `Lap`).
import type { Lap } from '../../../ipc/bindings/Lap';
import { normaliseCadence } from './sport';
import { dateToUnixSeconds } from './time';
import { FitDataError, numberOrNull, type FitMesg } from './types';

function nonNegativeInt(value: unknown): number | null {
  const n = numberOrNull(value);
  return n !== null && n >= 0 ? Math.min(65535, Math.round(n)) : null;
}

/**
 * One lap summary. The FIT lap start and end positions are dropped: positions live only in
 * the streams. A lap distance of 0 stays 0 (a rest lap).
 *
 * Throws a FitDataError when the lap has no start time.
 */
function toLap(lap: FitMesg, foot: boolean): Lap {
  const startTimeUtc = dateToUnixSeconds(lap.startTime);
  if (startTimeUtc === null) throw new FitDataError('A lap in the file has no start time.');
  return {
    startTimeUtc,
    elapsedTime: numberOrNull(lap.totalElapsedTime),
    movingTime: numberOrNull(lap.totalMovingTime) ?? numberOrNull(lap.totalTimerTime),
    timerTime: numberOrNull(lap.totalTimerTime),
    distance: numberOrNull(lap.totalDistance),
    avgSpeed: numberOrNull(lap.enhancedAvgSpeed) ?? numberOrNull(lap.avgSpeed),
    maxSpeed: numberOrNull(lap.enhancedMaxSpeed) ?? numberOrNull(lap.maxSpeed),
    avgGap: numberOrNull(lap.avgGradeAdjustedSpeed),
    avgHeartRate: numberOrNull(lap.avgHeartRate),
    maxHeartRate: numberOrNull(lap.maxHeartRate),
    ascent: numberOrNull(lap.totalAscent),
    descent: numberOrNull(lap.totalDescent),
    calories: numberOrNull(lap.totalCalories),
    avgPower: nonNegativeInt(lap.avgPower),
    avgCadence: normaliseCadence(lap.avgCadence ?? lap.avgRunningCadence, foot),
  };
}

/** Laps in file order; an empty list when the file has none. */
export function buildLaps(laps: readonly FitMesg[], foot = false): Lap[] {
  return laps.map((lap) => toLap(lap, foot));
}

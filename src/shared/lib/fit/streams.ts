// Record messages to column arrays (contract: vault-core domain/streams.rs).
import type { Streams } from '../../../ipc/bindings/Streams';
import { dateToUnixSeconds } from './time';
import { numberOrNull, type FitMesg } from './types';

const DEGREES_PER_SEMICIRCLE = 180 / 2 ** 31;

/** Degrees for a FIT position in semicircles, or null when absent. */
function semicirclesToDegrees(value: unknown): number | null {
  const semicircles = numberOrNull(value);
  return semicircles === null ? null : semicircles * DEGREES_PER_SEMICIRCLE;
}

/**
 * Builds the column arrays from `record` messages in file order.
 *
 * `time` is seconds since `startTimeUtc`. A record without a timestamp is left out of
 * every column, so all columns keep the same length and `time` has no gaps. A missing
 * value is null. Enhanced speed and altitude win over the plain fields.
 */
export function buildStreams(records: readonly FitMesg[], startTimeUtc: number): Streams {
  const streams: Streams = {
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
  for (const record of records) {
    const timestamp = dateToUnixSeconds(record.timestamp);
    if (timestamp === null) continue;
    streams.time.push(timestamp - startTimeUtc);
    streams.distance.push(numberOrNull(record.distance));
    streams.lat.push(semicirclesToDegrees(record.positionLat));
    streams.lon.push(semicirclesToDegrees(record.positionLong));
    streams.altitude.push(numberOrNull(record.enhancedAltitude) ?? numberOrNull(record.altitude));
    streams.heartRate.push(numberOrNull(record.heartRate));
    streams.speed.push(numberOrNull(record.enhancedSpeed) ?? numberOrNull(record.speed));
    streams.cadence.push(numberOrNull(record.cadence));
    streams.temperature.push(numberOrNull(record.temperature));
  }
  return streams;
}

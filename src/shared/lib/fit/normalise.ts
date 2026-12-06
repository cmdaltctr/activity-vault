// Decoded FIT messages to a ParsedActivity (task 5.3, design D2, D3, D4). Pure: no I/O.
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import { buildLaps } from './laps';
import { snakeCase, sportNames } from './sport';
import { buildStreams } from './streams';
import { dateToUnixSeconds, utcOffset } from './time';
import {
  FitDataError,
  numberOrNull,
  type DecodedMessages,
  type DecodeResult,
  type FitMesg,
} from './types';

/** Product name of the recording device, when the SDK knows the model (for example `fenix3_hr`). */
function deviceProduct(fileId: FitMesg): string | null {
  const name = fileId.garminProduct ?? fileId.faveroProduct;
  return typeof name === 'string' ? snakeCase(name) : null;
}

/** Total distance in metres; 0 (yoga, strength) is stored as null. */
function totalDistance(session: FitMesg): number | null {
  const distance = numberOrNull(session.totalDistance);
  return distance === 0 ? null : distance;
}

/**
 * The first session and its start time. Every watch tested writes one session per file;
 * multisport files with several sessions are not handled yet.
 *
 * Throws a FitDataError when there is no session or it has no start time.
 */
function firstSession(messages: DecodedMessages): { session: FitMesg; startTimeUtc: number } {
  const session = messages.sessionMesgs?.[0];
  if (session === undefined) throw new FitDataError('The activity file has no session.');
  const startTimeUtc = dateToUnixSeconds(session.startTime);
  if (startTimeUtc === null) throw new FitDataError('The activity has no start time.');
  return { session, startTimeUtc };
}

/** The session totals in SI units; a missing field is null. */
function sessionTotals(session: FitMesg) {
  return {
    distance: totalDistance(session),
    elapsedTime: numberOrNull(session.totalElapsedTime),
    movingTime: numberOrNull(session.totalMovingTime) ?? numberOrNull(session.totalTimerTime),
    ascent: numberOrNull(session.totalAscent),
    descent: numberOrNull(session.totalDescent),
    avgHeartRate: numberOrNull(session.avgHeartRate),
    maxHeartRate: numberOrNull(session.maxHeartRate),
    calories: numberOrNull(session.totalCalories),
    avgSpeed: numberOrNull(session.enhancedAvgSpeed) ?? numberOrNull(session.avgSpeed),
    maxSpeed: numberOrNull(session.enhancedMaxSpeed) ?? numberOrNull(session.maxSpeed),
    poolLength: numberOrNull(session.poolLength),
    numLengths: numberOrNull(session.numLengths),
  };
}

/** Builds the activity from its file_id, its first session, laps and records. */
function toActivity(
  messages: DecodedMessages,
  fileId: FitMesg,
  homeTimeZone: string,
): ParsedActivity {
  const { session, startTimeUtc } = firstSession(messages);
  const activityMesg = messages.activityMesgs?.[0];
  return {
    deviceSerial: numberOrNull(fileId.serialNumber) ?? 0,
    deviceProduct: deviceProduct(fileId),
    timeCreated: dateToUnixSeconds(fileId.timeCreated) ?? startTimeUtc,
    ...sportNames(session.sport, session.subSport),
    startTimeUtc,
    ...utcOffset(activityMesg, startTimeUtc, homeTimeZone),
    ...sessionTotals(session),
    laps: buildLaps(messages.lapMesgs ?? []),
    streams: buildStreams(messages.recordMesgs ?? [], startTimeUtc),
  };
}

/**
 * Normalises decoded messages.
 *
 * - `not_activity` when `file_id.type` is not `activity` (settings, monitoring and others).
 * - `damaged` when an activity file lacks a session or a start time.
 * - Otherwise the activity in SI units, degrees and Unix seconds. `homeTimeZone` (an IANA
 *   name from the profile) is used only when the file has no local time.
 */
export function normalise(messages: DecodedMessages, homeTimeZone: string): DecodeResult {
  const fileId = messages.fileIdMesgs?.[0];
  if (fileId?.type !== 'activity') return { kind: 'not_activity' };
  try {
    return { kind: 'activity', activity: toActivity(messages, fileId, homeTimeZone) };
  } catch (error) {
    if (error instanceof FitDataError) return { kind: 'damaged', reason: error.message };
    throw error;
  }
}

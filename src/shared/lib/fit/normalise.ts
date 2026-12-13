// Decoded FIT messages to a ParsedActivity or ParsedMonitoring (design D2, D3, D4, ADR-014). Pure: no I/O.
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import type { Streams } from '../../../ipc/bindings/Streams';
import { buildBestEfforts } from './best-efforts';
import { buildLaps } from './laps';
import { isMonitoringFileType, normaliseMonitoring } from './monitoring';
import { fitSportName, isFootSport, normaliseCadence, snakeCase, sportNames } from './sport';
import { buildStreams } from './streams';
import { dateToUnixSeconds, utcOffset } from './time';
import {
  FitDataError,
  numberOrNull,
  type DecodedMessages,
  type DecodeResult,
  type FitMesg,
} from './types';
import { buildHrZones } from './zones';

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

function streamExtrema(values: readonly (number | null)[]): {
  min: number | null;
  max: number | null;
} {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v !== null && Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return { min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null };
}

function nonNegativeInt(value: unknown, max: number): number | null {
  const n = numberOrNull(value);
  return n !== null && n >= 0 ? Math.min(max, Math.round(n)) : null;
}

function sessionSteps(session: FitMesg, foot: boolean): number | null {
  if (!foot) return null;
  const cycles = numberOrNull(session.totalCycles) ?? numberOrNull(session.totalStrides);
  if (cycles === null || cycles <= 0) return null;
  return Math.round(cycles * 2);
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

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const n = numberOrNull(value);
    if (n !== null) return n;
  }
  return null;
}

/** The session totals in SI units; a missing field is null. */
function sessionTotals(session: FitMesg, streams: Streams, foot: boolean) {
  const alt = streamExtrema(streams.altitude);
  return {
    distance: totalDistance(session),
    elapsedTime: numberOrNull(session.totalElapsedTime),
    movingTime: firstNumber(session.totalMovingTime, session.totalTimerTime),
    timerTime: numberOrNull(session.totalTimerTime),
    ascent: numberOrNull(session.totalAscent),
    descent: numberOrNull(session.totalDescent),
    minAltitude: firstNumber(session.enhancedMinAltitude, session.minAltitude, alt.min),
    maxAltitude: firstNumber(session.enhancedMaxAltitude, session.maxAltitude, alt.max),
    avgHeartRate: numberOrNull(session.avgHeartRate),
    maxHeartRate: numberOrNull(session.maxHeartRate),
    calories: numberOrNull(session.totalCalories),
    avgSpeed: firstNumber(session.enhancedAvgSpeed, session.avgSpeed),
    maxSpeed: firstNumber(session.enhancedMaxSpeed, session.maxSpeed),
    avgCadence: normaliseCadence(session.avgCadence ?? session.avgRunningCadence, foot),
    maxCadence: normaliseCadence(session.maxCadence ?? session.maxRunningCadence, foot),
    steps: sessionSteps(session, foot),
    avgPower: nonNegativeInt(session.avgPower, 65535),
    maxPower: nonNegativeInt(session.maxPower, 65535),
    aerobicTrainingEffect: numberOrNull(session.totalTrainingEffect),
    anaerobicTrainingEffect: numberOrNull(session.totalAnaerobicTrainingEffect),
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
  const { sport, subSport } = sportNames(session.sport, session.subSport);
  // Foot sports and records follow the FIT sport: the key loses it (`running/street` is `street`).
  const fitSport = fitSportName(session.sport);
  const foot = isFootSport(fitSport, subSport);
  const streams = buildStreams(messages.recordMesgs ?? [], startTimeUtc);
  const laps = buildLaps(messages.lapMesgs ?? [], foot);
  const totals = sessionTotals(session, streams, foot);
  const hrZones = buildHrZones(messages, session, streams);
  const bestEfforts = buildBestEfforts({
    fitSport,
    sport,
    subSport,
    distance: totals.distance,
    duration: totals.timerTime ?? totals.movingTime ?? totals.elapsedTime,
    ascent: totals.ascent,
    poolLength: totals.poolLength,
    laps,
    streams,
  });
  return {
    deviceSerial: numberOrNull(fileId.serialNumber) ?? 0,
    deviceProduct: deviceProduct(fileId),
    timeCreated: dateToUnixSeconds(fileId.timeCreated) ?? startTimeUtc,
    sport,
    subSport,
    startTimeUtc,
    ...utcOffset(activityMesg, startTimeUtc, homeTimeZone),
    ...totals,
    hrZones,
    bestEfforts,
    laps,
    streams,
  };
}

/**
 * Normalises decoded messages.
 *
 * - `monitoring` when `file_id.type` is a Garmin monitoring/wellness file with usable data.
 * - `not_activity` when `file_id.type` is neither `activity` nor a usable monitoring file.
 * - `damaged` when an activity file lacks a session or a start time.
 * - Otherwise the activity in SI units, degrees and Unix seconds. `homeTimeZone` (an IANA
 *   name from the profile) is used only when the file has no local time.
 */
export function normalise(messages: DecodedMessages, homeTimeZone: string): DecodeResult {
  const fileId = messages.fileIdMesgs?.[0];
  if (fileId !== undefined && isMonitoringFileType(fileId.type)) {
    const monitoring = normaliseMonitoring(messages, fileId, homeTimeZone);
    return monitoring === null ? { kind: 'not_activity' } : { kind: 'monitoring', monitoring };
  }
  if (fileId?.type !== 'activity') return { kind: 'not_activity' };
  try {
    return { kind: 'activity', activity: toActivity(messages, fileId, homeTimeZone) };
  } catch (error) {
    if (error instanceof FitDataError) return { kind: 'damaged', reason: error.message };
    throw error;
  }
}

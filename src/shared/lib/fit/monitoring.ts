// Monitoring FIT normaliser (`monitoring_b`, `monitoring_daily`, `monitoring_a`) (ADR-014).
// Pure and timezone-independent: never calls local-time Date getters.
import { Utils } from '@garmin/fitsdk';
import type { MonitoringDayInput } from '../../../ipc/bindings/MonitoringDayInput';
import type { MonitoringHrSample } from '../../../ipc/bindings/MonitoringHrSample';
import type { MonitoringStepBucket } from '../../../ipc/bindings/MonitoringStepBucket';
import type { ParsedMonitoring } from '../../../ipc/bindings/ParsedMonitoring';
import { snakeCase } from './sport';
import {
  dateToUnixSeconds,
  localTimestampToUnixSeconds,
  roundToQuarterHour,
  zoneOffsetSeconds,
} from './time';
import { numberOrNull, type DecodedMessages, type FitMesg } from './types';

const FIT_EPOCH_UNIX_S = Utils.FIT_EPOCH_MS / 1000;

const MONITORING_FILE_TYPES = new Set([
  'monitoringB',
  'monitoringDaily',
  'monitoringA',
  'monitoring_b',
  'monitoring_daily',
  'monitoring_a',
]);

const NON_STEP_TYPES = new Set(['cycling', 'swimming', 'sedentary', 'wheelchairPushing']);

/** True when `file_id.type` identifies a Garmin wellness/monitoring FIT file. */
export function isMonitoringFileType(fileType: unknown): boolean {
  return typeof fileType === 'string' && MONITORING_FILE_TYPES.has(fileType);
}

interface LocalClock {
  localDate: string;
  hourOfDay: number;
  minuteOfDay: number;
}

interface DayAccumulator {
  stepsByType: Map<string, number>;
  distByType: Map<string, number>;
  restingHr: number | null;
  minHr: number | null;
  maxHr: number | null;
}

interface MonitoringState {
  utcOffsetS: number;
  distFactors: Map<string, number>;
  days: Map<string, DayAccumulator>;
  hrSamples: Map<string, MonitoringHrSample>;
  stepBuckets: Map<string, MonitoringStepBucket>;
  lastFitTimestamp: number | null;
}

function toLocalClock(unixSeconds: number, utcOffsetS: number): LocalClock {
  const local = new Date((unixSeconds + utcOffsetS) * 1000);
  const y = String(local.getUTCFullYear()).padStart(4, '0');
  const m = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');
  const hourOfDay = local.getUTCHours();
  return {
    localDate: `${y}-${m}-${d}`,
    hourOfDay,
    minuteOfDay: hourOfDay * 60 + local.getUTCMinutes(),
  };
}

function firstTimestamp(messages: DecodedMessages, fileId: FitMesg): number {
  const candidates = [
    messages.monitoringInfoMesgs?.[0]?.timestamp,
    messages.monitoringMesgs?.[0]?.timestamp,
    messages.monitoringHrDataMesgs?.[0]?.timestamp,
    fileId.timeCreated,
  ];
  for (const raw of candidates) {
    const unix = dateToUnixSeconds(raw);
    if (unix !== null) return unix;
  }
  return 0;
}

function resolveOffset(messages: DecodedMessages, fileId: FitMesg, homeTimeZone: string): number {
  for (const info of messages.monitoringInfoMesgs ?? []) {
    const local = localTimestampToUnixSeconds(info.localTimestamp);
    const utc = dateToUnixSeconds(info.timestamp);
    if (local !== null && utc !== null) return roundToQuarterHour(local - utc);
  }
  return roundToQuarterHour(zoneOffsetSeconds(homeTimeZone, firstTimestamp(messages, fileId)));
}

function cyclesToDistanceMap(messages: DecodedMessages): Map<string, number> {
  const map = new Map<string, number>();
  for (const info of messages.monitoringInfoMesgs ?? []) {
    const types: readonly unknown[] = Array.isArray(info.activityType)
      ? info.activityType
      : [info.activityType];
    const factors: readonly unknown[] = Array.isArray(info.cyclesToDistance)
      ? info.cyclesToDistance
      : [info.cyclesToDistance];
    for (let i = 0; i < types.length; i += 1) {
      const actType = types[i];
      const factor = numberOrNull(factors[i]);
      if (typeof actType === 'string' && factor !== null && factor > 0) {
        map.set(actType, factor);
      }
    }
  }
  return map;
}

function validHr(value: unknown): number | null {
  const n = numberOrNull(value);
  if (n === null) return null;
  const rounded = Math.round(n);
  return rounded >= 20 && rounded <= 250 ? rounded : null;
}

function deviceProduct(fileId: FitMesg): string | null {
  const name = fileId.garminProduct ?? fileId.faveroProduct;
  return typeof name === 'string' ? snakeCase(name) : null;
}

function getOrCreateDay(days: Map<string, DayAccumulator>, localDate: string): DayAccumulator {
  let day = days.get(localDate);
  if (day === undefined) {
    day = {
      stepsByType: new Map(),
      distByType: new Map(),
      restingHr: null,
      minHr: null,
      maxHr: null,
    };
    days.set(localDate, day);
  }
  return day;
}

function resolveSteps(mesg: FitMesg, actType: string): number | null {
  if (NON_STEP_TYPES.has(actType)) return null;
  const direct = numberOrNull(mesg.steps);
  if (direct !== null && direct >= 0) return Math.round(direct);
  const cycles = numberOrNull(mesg.cycles);
  return cycles !== null && cycles >= 0 ? Math.round(cycles * 2) : null;
}

function resolveDistance(
  mesg: FitMesg,
  actType: string,
  distFactors: Map<string, number>,
): number | null {
  if (NON_STEP_TYPES.has(actType)) return null;
  const direct = numberOrNull(mesg.distance);
  if (direct !== null && direct >= 0) return direct;
  const cycles = numberOrNull(mesg.cycles);
  const factor = distFactors.get(actType);
  return cycles !== null && cycles >= 0 && factor !== undefined ? cycles * factor : null;
}

function resolveMesgUnix(mesg: FitMesg, state: MonitoringState): number | null {
  const direct = dateToUnixSeconds(mesg.timestamp);
  if (direct !== null) {
    state.lastFitTimestamp = direct - FIT_EPOCH_UNIX_S;
    return direct;
  }
  const ts16 = numberOrNull(mesg.timestamp16);
  if (ts16 === null || state.lastFitTimestamp === null) return null;
  const delta = (Math.round(ts16) - (state.lastFitTimestamp & 0xffff)) & 0xffff;
  state.lastFitTimestamp += delta;
  return state.lastFitTimestamp + FIT_EPOCH_UNIX_S;
}

function recordHrSample(
  state: MonitoringState,
  day: DayAccumulator,
  clock: LocalClock,
  hr: number,
): void {
  const key = `${clock.localDate}|${String(clock.minuteOfDay)}`;
  state.hrSamples.set(key, {
    localDate: clock.localDate,
    minuteOfDay: clock.minuteOfDay,
    heartRate: hr,
  });
  day.minHr = day.minHr === null ? hr : Math.min(day.minHr, hr);
  day.maxHr = day.maxHr === null ? hr : Math.max(day.maxHr, hr);
}

function recordSteps(
  state: MonitoringState,
  day: DayAccumulator,
  clock: LocalClock,
  actType: string,
  steps: number,
): void {
  const prev = day.stepsByType.get(actType) ?? 0;
  const delta = steps >= prev ? steps - prev : steps;
  day.stepsByType.set(actType, Math.max(prev, steps));
  if (delta <= 0) return;
  const key = `${clock.localDate}|${String(clock.hourOfDay)}`;
  const existing = state.stepBuckets.get(key);
  state.stepBuckets.set(key, {
    localDate: clock.localDate,
    hourOfDay: clock.hourOfDay,
    steps: (existing?.steps ?? 0) + delta,
  });
}

function ingestMonitoringMesg(mesg: FitMesg, state: MonitoringState): void {
  const unixS = resolveMesgUnix(mesg, state);
  if (unixS === null) return;
  const clock = toLocalClock(unixS, state.utcOffsetS);
  const day = getOrCreateDay(state.days, clock.localDate);
  const hr = validHr(mesg.heartRate);
  if (hr !== null) recordHrSample(state, day, clock, hr);

  const actType = typeof mesg.activityType === 'string' ? mesg.activityType : 'generic';
  const steps = resolveSteps(mesg, actType);
  if (steps !== null) recordSteps(state, day, clock, actType, steps);

  const dist = resolveDistance(mesg, actType, state.distFactors);
  if (dist !== null) {
    day.distByType.set(actType, Math.max(day.distByType.get(actType) ?? 0, dist));
  }
}

function ingestHrDataMesg(hrMesg: FitMesg, state: MonitoringState): void {
  const unixS = dateToUnixSeconds(hrMesg.timestamp);
  const resting = validHr(hrMesg.currentDayRestingHeartRate) ?? validHr(hrMesg.restingHeartRate);
  if (unixS === null || resting === null) return;
  const clock = toLocalClock(unixS, state.utcOffsetS);
  const day = getOrCreateDay(state.days, clock.localDate);
  day.restingHr = day.restingHr === null ? resting : Math.min(day.restingHr, resting);
}

function buildDayInputs(days: Map<string, DayAccumulator>): MonitoringDayInput[] {
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([localDate, acc]) => ({
      localDate,
      steps:
        acc.stepsByType.size > 0 ? [...acc.stepsByType.values()].reduce((a, b) => a + b, 0) : null,
      distanceM:
        acc.distByType.size > 0 ? [...acc.distByType.values()].reduce((a, b) => a + b, 0) : null,
      restingHr: acc.restingHr,
      minHr: acc.minHr,
      maxHr: acc.maxHr,
    }));
}

/**
 * Normalises decoded monitoring FIT messages into a [`ParsedMonitoring`] payload, or `null`
 * when the file contains no usable daily, heart-rate or step data.
 */
export function normaliseMonitoring(
  messages: DecodedMessages,
  fileId: FitMesg,
  homeTimeZone: string,
): ParsedMonitoring | null {
  const seedUnix =
    dateToUnixSeconds(messages.monitoringInfoMesgs?.[0]?.timestamp) ??
    dateToUnixSeconds(fileId.timeCreated);
  const state: MonitoringState = {
    utcOffsetS: resolveOffset(messages, fileId, homeTimeZone),
    distFactors: cyclesToDistanceMap(messages),
    days: new Map(),
    hrSamples: new Map(),
    stepBuckets: new Map(),
    lastFitTimestamp: seedUnix === null ? null : seedUnix - FIT_EPOCH_UNIX_S,
  };

  for (const mesg of messages.monitoringMesgs ?? []) ingestMonitoringMesg(mesg, state);
  for (const hrMesg of messages.monitoringHrDataMesgs ?? []) ingestHrDataMesg(hrMesg, state);

  const dayList = buildDayInputs(state.days);
  const hrSamples = [...state.hrSamples.values()].sort(
    (a, b) => a.localDate.localeCompare(b.localDate) || a.minuteOfDay - b.minuteOfDay,
  );
  const stepBuckets = [...state.stepBuckets.values()].sort(
    (a, b) => a.localDate.localeCompare(b.localDate) || a.hourOfDay - b.hourOfDay,
  );

  if (dayList.length === 0 && hrSamples.length === 0 && stepBuckets.length === 0) return null;
  return {
    deviceSerial: numberOrNull(fileId.serialNumber) ?? 0,
    deviceProduct: deviceProduct(fileId),
    days: dayList,
    hrSamples,
    stepBuckets,
  };
}

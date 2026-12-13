// Heart-rate zone extraction from FIT time_in_zone messages with stream fallback (ADR-014).
import type { HrZone } from '../../../ipc/bindings/HrZone';
import type { HrZones } from '../../../ipc/bindings/HrZones';
import type { Streams } from '../../../ipc/bindings/Streams';
import { numberOrNull, type DecodedMessages, type FitMesg } from './types';

const DEFAULT_MAX_HR = 190;
const MAX_STEP_SECONDS = 10;
const ZONE_RATIOS = [0.5, 0.6, 0.7, 0.8, 0.9] as const;

interface ZoneBound {
  minBpm: number;
  maxBpm: number | null;
}

function clampHr(value: unknown): number | null {
  const n = numberOrNull(value);
  if (n === null) return null;
  const rounded = Math.round(n);
  return rounded >= 20 && rounded <= 250 ? rounded : null;
}

function clampBpm(value: number): number {
  return Math.min(250, Math.max(0, Math.round(value)));
}

function numberArray(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  return value.map((item) => {
    const n = numberOrNull(item);
    return n !== null && n >= 0 ? n : 0;
  });
}

function standardBounds(maxHr: number): ZoneBound[] {
  const cuts = ZONE_RATIOS.map((ratio) => Math.round(maxHr * ratio));
  return cuts.map((minBpm, idx) => ({
    minBpm,
    maxBpm: cuts[idx + 1] ?? null,
  }));
}

function hasZoneTimes(m: FitMesg): boolean {
  return numberArray(m.timeInHrZone) !== null;
}

function isSessionReference(m: FitMesg): boolean {
  return m.referenceMesg === 'session' || m.referenceMesg === 18;
}

/**
 * One leg of a multi-session file (`zoneReference` set) takes only the session message with
 * its own `referenceIndex`. A single-session file prefers a session message, then any.
 */
function pickTimeInZoneMesg(
  messages: DecodedMessages,
  zoneReference: number | null,
): FitMesg | undefined {
  const list = messages.timeInZoneMesgs ?? [];
  if (zoneReference !== null) {
    return list.find(
      (m) =>
        isSessionReference(m) &&
        numberOrNull(m.referenceIndex) === zoneReference &&
        hasZoneTimes(m),
    );
  }
  return list.find((m) => isSessionReference(m) && hasZoneTimes(m)) ?? list.find(hasZoneTimes);
}

function resolveZoneBounds(
  idx: number,
  boundaries: number[] | null,
  fallback: ZoneBound,
): ZoneBound {
  if (boundaries === null || boundaries.length < 5) return fallback;
  const shift = boundaries.length >= 6 ? 0 : -1;
  const minRaw = idx + shift >= 0 ? boundaries[idx + shift] : undefined;
  const highRaw = idx < 4 ? boundaries[idx + shift + 1] : undefined;
  return {
    minBpm: minRaw === undefined ? fallback.minBpm : clampBpm(minRaw),
    maxBpm: highRaw === undefined ? null : clampBpm(highRaw),
  };
}

function buildZonesFromFit(
  times: number[],
  boundaries: number[] | null,
  maxHr: number | null,
): HrZones | null {
  const offset = times.length >= 6 ? 1 : 0;
  const zoneTimes = [0, 1, 2, 3, 4].map((i) => times[i + offset] ?? 0);
  if (!zoneTimes.some((s) => s > 0)) return null;

  const fallbackBounds = standardBounds(maxHr ?? DEFAULT_MAX_HR);
  const zones: HrZone[] = fallbackBounds.map((fallback, idx) => {
    const bound = resolveZoneBounds(idx, boundaries, fallback);
    return { zone: idx + 1, ...bound, seconds: zoneTimes[idx] ?? 0 };
  });
  return { source: 'fit', maxHeartRate: maxHr, zones };
}

function zoneIndexForHr(hr: number, bounds: readonly ZoneBound[]): number {
  const z1Min = bounds[0]?.minBpm ?? 95;
  if (hr < z1Min) return -1;
  for (let z = 0; z < 4; z += 1) {
    const high = bounds[z]?.maxBpm;
    if (high !== null && high !== undefined && hr < high) return z;
  }
  return 4;
}

function stepSeconds(times: readonly number[], index: number): number {
  const prev = times[index - 1];
  const curr = times[index];
  if (prev === undefined || curr === undefined) return 0;
  const rawDt = curr - prev;
  return rawDt > 0 ? Math.min(rawDt, MAX_STEP_SECONDS) : 0;
}

function sampleHrAt(heartRate: readonly (number | null)[], index: number): number | null {
  const hr = heartRate[index] ?? heartRate[index - 1];
  return typeof hr === 'number' && Number.isFinite(hr) ? hr : null;
}

function computeZonesFromStreams(streams: Streams, maxHr: number): HrZones | null {
  if (!streams.heartRate.some((hr) => hr !== null && Number.isFinite(hr))) return null;

  const bounds = standardBounds(maxHr);
  const seconds = [0, 0, 0, 0, 0];
  for (let i = 1; i < streams.heartRate.length; i += 1) {
    const dt = stepSeconds(streams.time, i);
    const hr = sampleHrAt(streams.heartRate, i);
    const zoneIdx = dt > 0 && hr !== null ? zoneIndexForHr(hr, bounds) : -1;
    if (zoneIdx >= 0) seconds[zoneIdx] = (seconds[zoneIdx] ?? 0) + dt;
  }

  const zones: HrZone[] = bounds.map((b, idx) => ({
    zone: idx + 1,
    minBpm: b.minBpm,
    maxBpm: b.maxBpm,
    seconds: seconds[idx] ?? 0,
  }));
  return { source: 'computed', maxHeartRate: maxHr, zones };
}

function streamMaxHr(streams: Streams): number {
  let max = 0;
  for (const hr of streams.heartRate) {
    if (hr !== null && Number.isFinite(hr) && hr > max) max = hr;
  }
  return Math.round(max);
}

/**
 * Extracts five heart-rate zones from FIT `time_in_zone` or `session.time_in_hr_zone`,
 * falling back to computing time in standard max-HR zones from heart-rate stream samples.
 *
 * For one leg of a multi-session file, pass the leg's `zoneReference` from `splitSessions`
 * with that leg's session and streams: only its own `time_in_zone` message is read (design
 * D1 step 6). Null (the default, a single-session file) keeps the fallback to any message.
 */
export function buildHrZones(
  messages: DecodedMessages,
  session: FitMesg,
  streams: Streams,
  zoneReference: number | null = null,
): HrZones | null {
  const targetMaxHr = clampHr(messages.zonesTargetMesgs?.[0]?.maxHeartRate);
  const sessionMaxHr = clampHr(session.maxHeartRate);
  const tiz = pickTimeInZoneMesg(messages, zoneReference);
  if (tiz !== undefined) {
    const times = numberArray(tiz.timeInHrZone);
    if (times !== null) {
      const maxHr = clampHr(tiz.maxHeartRate) ?? targetMaxHr ?? sessionMaxHr;
      const parsed = buildZonesFromFit(times, numberArray(tiz.hrZoneHighBoundary), maxHr);
      if (parsed !== null) return parsed;
    }
  }
  const sessionTimes = numberArray(session.timeInHrZone);
  if (sessionTimes !== null) {
    const parsed = buildZonesFromFit(sessionTimes, null, targetMaxHr ?? sessionMaxHr);
    if (parsed !== null) return parsed;
  }

  const maxHr =
    targetMaxHr ?? Math.min(250, Math.max(sessionMaxHr ?? 0, streamMaxHr(streams), DEFAULT_MAX_HR));
  return computeZonesFromStreams(streams, maxHr);
}

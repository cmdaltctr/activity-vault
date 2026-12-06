// Time conversions for the normaliser (design D4). Nothing here reads the Mac's time zone:
// local-time Date methods are never used, so a rebuild in another zone gives the same months.
import { Utils } from '@garmin/fitsdk';
import type { FitMesg } from './types';

const FIT_EPOCH_UNIX_S = Utils.FIT_EPOCH_MS / 1000;
const QUARTER_HOUR_S = 15 * 60;

/** Unix seconds for a decoded `date_time` field (a `Date`), or null when it is not one. */
export function dateToUnixSeconds(value: unknown): number | null {
  if (!(value instanceof Date)) return null;
  const ms = value.getTime();
  return Number.isNaN(ms) ? null : Math.round(ms / 1000);
}

/**
 * Unix seconds for a decoded `local_date_time` field. The decoder returns it as seconds
 * since the FIT epoch (1989-12-31 00:00:00 UTC), not as a `Date` (TDR-005).
 */
export function localTimestampToUnixSeconds(value: unknown): number | null {
  if (typeof value !== 'number' || Number.isNaN(value)) return null;
  return value + FIT_EPOCH_UNIX_S;
}

/** Rounds an offset in seconds to the nearest 15 minutes. Never returns -0. */
export function roundToQuarterHour(seconds: number): number {
  // `+ 0` turns -0 (from rounding a small negative offset) into 0.
  return Math.round(seconds / QUARTER_HOUR_S) * QUARTER_HOUR_S + 0;
}

/**
 * Offset of an IANA time zone from UTC at an instant, in seconds (east is positive).
 * Throws a RangeError when the zone name is unknown.
 */
export function zoneOffsetSeconds(timeZone: string, unixSeconds: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(unixSeconds * 1000));
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value);
  const wallClockAsUtcMs = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return wallClockAsUtcMs / 1000 - unixSeconds;
}

/**
 * The activity's offset from UTC, rounded to 15 minutes.
 *
 * Comes from `activity.localTimestamp - activity.timestamp` (the same instant in local time
 * and UTC). When the file lacks either field, uses the profile's home time zone at the
 * start time and flags the offset as estimated.
 */
export function utcOffset(
  activity: FitMesg | undefined,
  startTimeUtc: number,
  homeTimeZone: string,
): { utcOffsetS: number; offsetEstimated: boolean } {
  const local = localTimestampToUnixSeconds(activity?.localTimestamp);
  const utc = dateToUnixSeconds(activity?.timestamp);
  if (local !== null && utc !== null) {
    return { utcOffsetS: roundToQuarterHour(local - utc), offsetEstimated: false };
  }
  const estimate = zoneOffsetSeconds(homeTimeZone, startTimeUtc);
  return { utcOffsetS: roundToQuarterHour(estimate), offsetEstimated: true };
}

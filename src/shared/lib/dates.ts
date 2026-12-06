// Local dates, durations and month labels (AGENTS.md section 10; specs activity-list,
// activity-detail and activity-totals).
//
// An activity's local start time is `startTimeUtc + utcOffsetS`, as recorded by the watch
// (design D4). It must not depend on the Mac's time zone, so the offset is added and the
// result is read with UTC getters only. No Intl date formatting: month names are fixed
// here so every engine shows the same text.
import { DASH, formatClock } from './units';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad = (value: number): string => String(value).padStart(2, '0');

/** The watch's local start as a Date whose UTC fields are the local fields. */
function localFields(startTimeUtc: number, utcOffsetS: number): Date {
  return new Date((startTimeUtc + utcOffsetS) * 1000);
}

/** Local start date, for example "1 Feb 2019". */
export function formatLocalDate(startTimeUtc: number, utcOffsetS: number): string {
  const local = localFields(startTimeUtc, utcOffsetS);
  return `${String(local.getUTCDate())} ${monthShort(local.getUTCMonth() + 1)} ${String(local.getUTCFullYear())}`;
}

/** Local start time, 24-hour, for example "07:05". */
export function formatLocalTime(startTimeUtc: number, utcOffsetS: number): string {
  const local = localFields(startTimeUtc, utcOffsetS);
  return `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/** Activity duration as h:mm, rounded to the nearest minute ("1:02", "125:07"). */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return DASH;
  const minutes = Math.round(seconds / 60);
  return `${String(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Lap duration as m:ss, or h:mm:ss from one hour, rounded to the nearest second. */
export function formatLapDuration(seconds: number | null): string {
  return seconds === null ? DASH : formatClock(seconds);
}

/** Month view title, for example "March 2019". `month` is 1 to 12. */
export function formatMonthYear(year: number, month: number): string {
  return `${MONTHS[month - 1] ?? ''} ${String(year)}`;
}

/** Three-letter month for chart axes, for example "Sep". `month` is 1 to 12. */
export function monthShort(month: number): string {
  return (MONTHS[month - 1] ?? '').slice(0, 3);
}

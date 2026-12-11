// Pure UTC-calendar date stepping and formatting for the health pages (Heart Rate, Sleep,
// Training & Fitness). All
// arithmetic runs on `YYYY-MM-DD` strings via `Date.UTC` so DST changes and the
// host time zone never shift a date by a day.
import type { HealthGranularity } from '../../ipc/bindings/HealthGranularity';
import type { HealthRange } from '../../ipc/bindings/HealthRange';
import { monthShort } from './dates';

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Parses a `YYYY-MM-DD` string into numeric calendar fields. */
function parseIsoParts(iso: string): readonly [year: number, month: number, day: number] {
  const [y = '1970', m = '01', d = '01'] = iso.split('-');
  return [Number(y), Number(m), Number(d)];
}

/** Formats a UTC Date's calendar fields as `YYYY-MM-DD`. */
function formatUtcIso(date: Date): string {
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Current local calendar date as `YYYY-MM-DD`. */
export function todayIso(now: Date = new Date()): string {
  return `${String(now.getFullYear()).padStart(4, '0')}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** Shifts a `YYYY-MM-DD` string by `days` using UTC calendar arithmetic. */
export function addUtcDays(iso: string, days: number): string {
  const [year, month, day] = parseIsoParts(iso);
  return formatUtcIso(new Date(Date.UTC(year, month - 1, day + days)));
}

/** Shifts a `YYYY-MM-DD` string by `years`, clamping 29 Feb to 28 Feb on non-leap years. */
export function addUtcYears(iso: string, years: number): string {
  const [year, month, day] = parseIsoParts(iso);
  const targetYear = year + years;
  const maxDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  return formatUtcIso(new Date(Date.UTC(targetYear, month - 1, Math.min(day, maxDay))));
}

/** Steps `endDate` backward (`-1`) or forward (`1`) for `range`, clamped at `today`. */
export function stepEndDate(
  endDate: string,
  range: HealthRange,
  direction: -1 | 1,
  today: string,
): string {
  if (direction === 1 && endDate >= today) return today;
  const next =
    range === 'day1'
      ? addUtcDays(endDate, direction)
      : range === 'days7'
        ? addUtcDays(endDate, direction * 7)
        : range === 'weeks4'
          ? addUtcDays(endDate, direction * 28)
          : addUtcYears(endDate, direction);
  return direction === 1 && next > today ? today : next;
}

/** True when `endDate` is strictly before `today`. */
export function canStepNext(endDate: string, today: string): boolean {
  return endDate < today;
}

/** Start date matching `vault-core`'s `get_heart_rate_summary` window for `endDate`. */
export function expectedStartDate(endDate: string, range: HealthRange): string {
  if (range === 'day1') return endDate;
  if (range === 'days7') return addUtcDays(endDate, -6);
  if (range === 'weeks4') return addUtcDays(endDate, -27);
  const [year, month, day] = parseIsoParts(endDate);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const daysSinceMonday = (utc.getUTCDay() + 6) % 7;
  return addUtcDays(endDate, -(daysSinceMonday + 51 * 7));
}

/** Formats `YYYY-MM-DD` as `"6 Dec 2026"` without depending on host `Intl` locale or TZ. */
export function formatCalendarDate(iso: string): string {
  const [year, month, day] = parseIsoParts(iso);
  return `${String(day)} ${monthShort(month)} ${String(year)}`;
}

/** Formats the range readout: single date on `1 Day`, otherwise `"start – end"`. */
export function formatRangeLabel(startDate: string, endDate: string, range: HealthRange): string {
  if (range === 'day1' || startDate === endDate) return formatCalendarDate(endDate);
  return `${formatCalendarDate(startDate)} – ${formatCalendarDate(endDate)}`;
}

/** Chart subtitle matching the selected range or returned bucket granularity. */
export function rangeSubtitle(range: HealthRange, granularity?: HealthGranularity): string {
  if (granularity === 'intraday') return 'Hourly Heart Rate';
  if (granularity === 'daily') return 'Daily Heart Rate';
  if (granularity === 'weekly') return 'Weekly Averages';
  if (granularity === 'monthly') return 'Monthly Averages';
  if (range === 'day1') return 'Hourly Heart Rate';
  if (range === 'year1') return 'Weekly Averages';
  if (range === 'all') return 'Monthly Averages';
  return 'Daily Heart Rate';
}

/** Human-readable unit used in previous/next button labels. */
export function rangeStepUnit(range: HealthRange): string {
  if (range === 'day1') return 'day';
  if (range === 'days7') return '7 days';
  if (range === 'weeks4') return '4 weeks';
  return 'year';
}

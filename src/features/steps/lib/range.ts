// Pure UTC-calendar date-stepping and range formatting helpers for the Steps page.
// All date arithmetic runs on `YYYY-MM-DD` strings in UTC so local time zones and
// daylight-saving shifts never skew a day count.
import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { StepsGrouping } from '../../../ipc/bindings/StepsGrouping';
import { monthShort } from '../../../shared/lib/dates';

export type YearStepsGrouping = 'weekly' | 'monthly';

interface IsoParts {
  year: number;
  month: number;
  day: number;
}

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

/** Formats numeric calendar parts as `YYYY-MM-DD`. */
export function formatIsoDate(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** Parses `YYYY-MM-DD` into year, month (1..12) and day (1..31). */
export function parseIsoDate(iso: string): IsoParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (match === null) {
    throw new Error(`Invalid ISO date: ${iso}`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** Today's local calendar date as `YYYY-MM-DD`. */
export function todayIso(now: Date = new Date()): string {
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Adds `deltaDays` to a `YYYY-MM-DD` string using UTC calendar arithmetic. */
export function addDays(iso: string, deltaDays: number): string {
  const { year, month, day } = parseIsoDate(iso);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatIsoDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** Adds `deltaYears` to a `YYYY-MM-DD` string, clamping 29 Feb to 28 Feb on non-leap years. */
export function addYears(iso: string, deltaYears: number): string {
  const { year, month, day } = parseIsoDate(iso);
  const targetYear = year + deltaYears;
  const maxDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  return formatIsoDate(targetYear, month, Math.min(day, maxDay));
}

/** Adds `deltaMonths` to the first day of `iso`'s month using UTC calendar arithmetic. */
function shiftMonthStart(iso: string, deltaMonths: number): string {
  const { year, month } = parseIsoDate(iso);
  const shifted = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return formatIsoDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1);
}

/** Monday (`YYYY-MM-DD`) of the ISO week containing `iso`. */
function mondayOfWeek(iso: string): string {
  const { year, month, day } = parseIsoDate(iso);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = Sun, 1 = Mon
  const offset = (weekday + 6) % 7;
  return addDays(iso, -offset);
}

/** True when stepping forward is allowed (`endDate` is before `today`). */
export function canStepNext(endDate: string, today: string): boolean {
  return endDate < today;
}

/** True when the user has navigated into the past (so the Today button shows). */
export function isInPast(endDate: string, today: string): boolean {
  return endDate < today;
}

/**
 * Steps `endDate` backward (`-1`) or forward (`1`) by one window for `range`.
 * Forward steps are clamped to `today`, and never advance past `today`.
 */
export function stepEndDate(
  endDate: string,
  range: HealthRange,
  direction: -1 | 1,
  today: string,
): string {
  if (direction === 1 && !canStepNext(endDate, today)) return endDate;
  let next: string;
  switch (range) {
    case 'day1':
      next = addDays(endDate, direction);
      break;
    case 'days7':
      next = addDays(endDate, direction * 7);
      break;
    case 'weeks4':
      next = addDays(endDate, direction * 28);
      break;
    case 'year1':
    case 'all':
    case 'custom':
      next = addYears(endDate, direction);
      break;
  }
  if (direction === 1 && next > today) return today;
  return next;
}

/** Grouping sent to `getStepsSummary` for the selected range and year toggle. */
export function effectiveGrouping(
  range: HealthRange,
  yearGrouping: YearStepsGrouping,
): StepsGrouping {
  return range === 'year1' || range === 'all' || range === 'custom' ? yearGrouping : 'daily';
}

/**
 * Expected window start date matching `vault-core`'s `get_steps_summary` rules, used
 * while a query is loading so the date range heading stays stable.
 */
export function defaultRangeStart(
  endDate: string,
  range: HealthRange,
  grouping: StepsGrouping,
): string {
  switch (range) {
    case 'day1':
      return endDate;
    case 'days7':
      return addDays(endDate, -6);
    case 'weeks4':
      return addDays(endDate, -27);
    case 'year1':
    case 'all':
    case 'custom':
      if (grouping === 'weekly') return addDays(mondayOfWeek(endDate), -51 * 7);
      if (grouping === 'monthly') return shiftMonthStart(endDate, -11);
      return addDays(endDate, -364);
  }
}

/** Formats `YYYY-MM-DD` as British short date, e.g. `"6 Dec 2026"`. */
export function formatDateDisplay(iso: string): string {
  const { year, month, day } = parseIsoDate(iso);
  return `${String(day)} ${monthShort(month)} ${String(year)}`;
}

/** Formats the active range label, e.g. `"8 Dec 2025 – 6 Dec 2026"` or `"6 Dec 2026"`. */
export function formatDateRangeLabel(
  range: HealthRange,
  startDate: string,
  endDate: string,
): string {
  if (range === 'day1' || startDate === endDate) {
    return formatDateDisplay(endDate);
  }
  return `${formatDateDisplay(startDate)} – ${formatDateDisplay(endDate)}`;
}

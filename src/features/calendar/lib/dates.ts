// Pure, timezone-independent YYYY-MM-DD calendar date maths and period labels (design D6, D7).
import { formatMonthYear, monthShort } from '../../../shared/lib/dates';

/** Calendar view granularity in the top segmented control. */
export type CalendarViewMode = 'week' | 'month' | 'year';

/** Short weekday column headings, Monday to Sunday. */
export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Full month names in British English, January to December. */
export const MONTH_NAMES = [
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
] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EN_DASH = '–';

const pad2 = (value: number): string => String(value).padStart(2, '0');
const pad4 = (value: number): string => String(value).padStart(4, '0');

/** Constructs a UTC midnight Date without the JS 0..99 -> 1900..1999 year shift. */
function utcDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/** Number of days in a calendar month (`month` is 1..12). */
function daysInMonth(year: number, month: number): number {
  return utcDate(year, month + 1, 0).getUTCDate();
}

/** Parses and validates a `YYYY-MM-DD` string using pure UTC calendar checks. */
export function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const match = ISO_DATE_RE.exec(iso);
  if (match === null) {
    throw new RangeError(`Invalid ISO date "${iso}": expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = utcDate(year, month, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date "${iso}".`);
  }
  return { year, month, day };
}

/** Formats validated calendar date parts as `YYYY-MM-DD`. */
export function formatIsoDate(year: number, month: number, day: number): string {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 0 ||
    year > 9999
  ) {
    throw new RangeError(`Invalid date parts: ${String(year)}-${String(month)}-${String(day)}.`);
  }
  const date = utcDate(year, month, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date: ${String(year)}-${String(month)}-${String(day)}.`);
  }
  return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
}

/** Formats the local calendar date (`YYYY-MM-DD`) of `now` (default: current time). */
export function todayLocalDate(now: Date = new Date()): string {
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Shifts a `YYYY-MM-DD` date by an integer number of days in pure UTC calendar maths. */
export function addDays(iso: string, delta: number): string {
  if (!Number.isInteger(delta)) {
    throw new RangeError(`Day delta must be an integer, got ${String(delta)}.`);
  }
  const { year, month, day } = parseIsoDate(iso);
  const shifted = utcDate(year, month, day + delta);
  return formatIsoDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** Monday (`YYYY-MM-DD`) of the ISO week (Mon=0..Sun=6) containing `iso`. */
export function startOfIsoWeek(iso: string): string {
  const { year, month, day } = parseIsoDate(iso);
  const weekday = (utcDate(year, month, day).getUTCDay() + 6) % 7;
  return addDays(iso, -weekday);
}

/** Sunday (`YYYY-MM-DD`) of the ISO week containing `iso`. */
export function endOfIsoWeek(iso: string): string {
  return addDays(startOfIsoWeek(iso), 6);
}

/** Moves `anchor` forward or back by one week, month, or year, clamping invalid day numbers. */
export function shiftPeriod(anchor: string, view: CalendarViewMode, delta: -1 | 1): string {
  if (view === 'week') {
    return addDays(anchor, delta * 7);
  }
  const { year, month, day } = parseIsoDate(anchor);
  if (view === 'month') {
    const totalMonths = year * 12 + (month - 1) + delta;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (totalMonths % 12) + 1;
    const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));
    return formatIsoDate(targetYear, targetMonth, clampedDay);
  }
  const targetYear = year + delta;
  const clampedDay = Math.min(day, daysInMonth(targetYear, month));
  return formatIsoDate(targetYear, month, clampedDay);
}

/** First and last `YYYY-MM-DD` dates strictly belonging to `year`/`month` (`month` is 1..12). */
export function monthOwnRange(year: number, month: number): { startDate: string; endDate: string } {
  const startDate = formatIsoDate(year, month, 1);
  const endDate = formatIsoDate(year, month, daysInMonth(year, month));
  return { startDate, endDate };
}

/**
 * Inclusive `YYYY-MM-DD` range to query for `view`. Month view covers all displayed grid weeks
 * (including leading and trailing adjacent-month cells).
 */
export function periodRange(
  anchor: string,
  view: CalendarViewMode,
): { startDate: string; endDate: string } {
  if (view === 'week') {
    return { startDate: startOfIsoWeek(anchor), endDate: endOfIsoWeek(anchor) };
  }
  const { year, month } = parseIsoDate(anchor);
  if (view === 'month') {
    const own = monthOwnRange(year, month);
    return {
      startDate: startOfIsoWeek(own.startDate),
      endDate: endOfIsoWeek(own.endDate),
    };
  }
  return {
    startDate: formatIsoDate(year, 1, 1),
    endDate: formatIsoDate(year, 12, 31),
  };
}

/** Human-readable period heading for the Calendar top bar. */
export function formatPeriodLabel(anchor: string, view: CalendarViewMode): string {
  const { year, month } = parseIsoDate(anchor);
  if (view === 'year') return String(year);
  if (view === 'month') return formatMonthYear(year, month);

  const start = parseIsoDate(startOfIsoWeek(anchor));
  const end = parseIsoDate(endOfIsoWeek(anchor));
  if (start.year === end.year && start.month === end.month) {
    return `${String(start.day)}${EN_DASH}${String(end.day)} ${monthShort(end.month)} ${String(end.year)}`;
  }
  if (start.year === end.year) {
    return `${String(start.day)} ${monthShort(start.month)} ${EN_DASH} ${String(end.day)} ${monthShort(end.month)} ${String(end.year)}`;
  }
  return `${String(start.day)} ${monthShort(start.month)} ${String(start.year)} ${EN_DASH} ${String(end.day)} ${monthShort(end.month)} ${String(end.year)}`;
}

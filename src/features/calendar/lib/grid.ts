// Pure calendar grid, totals, and upcoming schedule builders for Week, Month, and Year views (D6, D7).
import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { CalendarEntry } from '../../../ipc/bindings/CalendarEntry';
import type { CalendarYearDay } from '../../../ipc/bindings/CalendarYearDay';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import { formatDuration } from '../../../shared/lib/dates';
import { sportName } from '../../../shared/lib/sports';
import { DASH, formatCalories } from '../../../shared/lib/units';
import { activityDurationSeconds, buildActivityChips, type CalendarActivityChip } from './chips';
import {
  MONTH_NAMES,
  addDays,
  endOfIsoWeek,
  monthOwnRange,
  parseIsoDate,
  startOfIsoWeek,
} from './dates';

export { formatCalories };

/** Aggregated completed-activity metrics for a week row, week view, or month summary bar. */
export interface CalendarTotalsSummary {
  activities: number;
  distanceM: number;
  durationS: number;
  calories: number;
  hasCalories: boolean;
}

/** A calendar schedule entry resolved against its saved workout template. */
export interface ScheduledCalendarItem {
  entry: CalendarEntry;
  template: SavedWorkoutTemplate;
}

/** One day cell in Month or Week view, combining completed activities and scheduled workouts. */
export interface CalendarDayCell {
  date: string;
  dayOfMonth: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  /** One chip per activity, and one per multisport activity on its first leg's date (D9). */
  activities: CalendarActivityChip[];
  scheduled: ScheduledCalendarItem[];
}

/** One Monday-to-Sunday row in Month view with weekly completed-activity totals. */
export interface CalendarMonthWeekRow {
  weekStart: string;
  days: CalendarDayCell[];
  totals: CalendarTotalsSummary;
}

/** One day inside a Year view mini-month calendar. */
interface CalendarYearMiniDay {
  date: string;
  dayOfMonth: number;
  inMonth: boolean;
  isToday: boolean;
  activityCount: number;
  sports: string[];
  scheduledCount: number;
}

/** One mini-month calendar in Year view (Monday to Sunday weeks). */
export interface CalendarYearMiniMonth {
  year: number;
  month: number;
  name: string;
  weeks: CalendarYearMiniDay[][];
}

/** Transition legs are not a sport: calendar totals and the sport filter leave them out (D2). */
const TRANSITION_SPORT = 'transition';

/**
 * Summarises completed activities into count, total metres, total seconds, and calories. Each
 * multisport leg counts on its own; transition legs are left out (D2).
 */
export function summariseActivities(rows: readonly CalendarActivityRow[]): CalendarTotalsSummary {
  let activities = 0;
  let distanceM = 0;
  let durationS = 0;
  let calories = 0;
  let hasCalories = false;
  for (const row of rows) {
    if (row.sport === TRANSITION_SPORT) continue;
    activities += 1;
    if (row.distance !== null) distanceM += row.distance;
    durationS += activityDurationSeconds(row);
    if (row.calories !== null) {
      calories += row.calories;
      hasCalories = true;
    }
  }
  return {
    activities,
    distanceM,
    durationS,
    calories,
    hasCalories,
  };
}

/**
 * Distinct sport keys recorded strictly within `year`/`month`, sorted by count desc then name asc.
 * Never `transition` (D2).
 */
export function availableSportsForMonth(
  rows: readonly CalendarActivityRow[],
  year: number,
  month: number,
): string[] {
  const { startDate, endDate } = monthOwnRange(year, month);
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.localDate < startDate || row.localDate > endDate) continue;
    if (row.sport === TRANSITION_SPORT) continue;
    counts.set(row.sport, (counts.get(row.sport) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort(
      ([sportA, countA], [sportB, countB]) =>
        countB - countA ||
        sportName(sportA).localeCompare(sportName(sportB), 'en-GB') ||
        sportA.localeCompare(sportB),
    )
    .map(([key]) => key);
}

/**
 * Summarises completed activities strictly inside `year`/`month`, optionally filtered by a single
 * sport key. Excludes adjacent-month spillover cells so Month Totals never double-count.
 */
export function summariseMonthTotals(
  rows: readonly CalendarActivityRow[],
  year: number,
  month: number,
  sportFilter: string | null,
): CalendarTotalsSummary {
  const { startDate, endDate } = monthOwnRange(year, month);
  const filtered = rows.filter(
    (row) =>
      row.localDate >= startDate &&
      row.localDate <= endDate &&
      (sportFilter === null || row.sport === sportFilter),
  );
  return summariseActivities(filtered);
}

function compareScheduledItems(a: ScheduledCalendarItem, b: ScheduledCalendarItem): number {
  return (
    a.entry.date.localeCompare(b.entry.date) ||
    a.template.name.localeCompare(b.template.name, 'en-GB') ||
    a.entry.id.localeCompare(b.entry.id)
  );
}

/** Groups items by local date, keeping their order inside each date. */
function groupByLocalDate<T extends { localDate: string }>(items: readonly T[]): Map<string, T[]> {
  const byDate = new Map<string, T[]>();
  for (const item of items) {
    const bucket = byDate.get(item.localDate);
    if (bucket === undefined) {
      byDate.set(item.localDate, [item]);
    } else {
      bucket.push(item);
    }
  }
  return byDate;
}

/**
 * Day buckets for Month and Week views: chips to show and leg rows to total, by local date.
 * Only the grid's own dates are read from them, so a chip or row dated outside the grid (the
 * other legs of a race that crosses its edge) is neither drawn nor counted.
 */
interface ActivitiesByDate {
  chips: ReadonlyMap<string, CalendarActivityChip[]>;
  rows: ReadonlyMap<string, CalendarActivityRow[]>;
}

function groupActivitiesByDate(activities: readonly CalendarActivityRow[]): ActivitiesByDate {
  return {
    chips: groupByLocalDate(buildActivityChips(activities)),
    rows: groupByLocalDate(activities),
  };
}

function groupScheduledByDate(calendar: TrainingCalendar): Map<string, ScheduledCalendarItem[]> {
  const templatesById = new Map(calendar.templates.map((template) => [template.id, template]));
  const byDate = new Map<string, ScheduledCalendarItem[]>();
  for (const entry of calendar.entries) {
    const template = templatesById.get(entry.templateId);
    if (template === undefined) continue;
    const item: ScheduledCalendarItem = { entry, template };
    const bucket = byDate.get(entry.date);
    if (bucket === undefined) {
      byDate.set(entry.date, [item]);
    } else {
      bucket.push(item);
    }
  }
  for (const bucket of byDate.values()) {
    bucket.sort(compareScheduledItems);
  }
  return byDate;
}

function buildWeekRow(
  weekStart: string,
  today: string,
  activeMonth: { year: number; month: number } | null,
  activitiesByDate: ActivitiesByDate,
  scheduledByDate: ReadonlyMap<string, ScheduledCalendarItem[]>,
): CalendarMonthWeekRow {
  const days: CalendarDayCell[] = [];
  const weekActivities: CalendarActivityRow[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const date = addDays(weekStart, offset);
    const parsed = parseIsoDate(date);
    const dayScheduled = scheduledByDate.get(date) ?? [];
    weekActivities.push(...(activitiesByDate.rows.get(date) ?? []));
    days.push({
      date,
      dayOfMonth: parsed.day,
      inCurrentMonth:
        activeMonth === null ||
        (parsed.year === activeMonth.year && parsed.month === activeMonth.month),
      isToday: date === today,
      activities: activitiesByDate.chips.get(date) ?? [],
      scheduled: dayScheduled,
    });
  }
  return {
    weekStart,
    days,
    totals: summariseActivities(weekActivities),
  };
}

/**
 * Builds 4 to 6 Monday-to-Sunday week rows covering `year`/`month`, with muted adjacent-month
 * cells (`inCurrentMonth: false`) and per-week totals across each row's 7 displayed days.
 */
export function buildMonthGrid(
  year: number,
  month: number,
  today: string,
  activities: readonly CalendarActivityRow[],
  calendar: TrainingCalendar,
): CalendarMonthWeekRow[] {
  const own = monthOwnRange(year, month);
  const gridStart = startOfIsoWeek(own.startDate);
  const gridEnd = endOfIsoWeek(own.endDate);
  const activitiesByDate = groupActivitiesByDate(activities);
  const scheduledByDate = groupScheduledByDate(calendar);

  const rows: CalendarMonthWeekRow[] = [];
  let weekStart = gridStart;
  while (weekStart <= gridEnd) {
    rows.push(buildWeekRow(weekStart, today, { year, month }, activitiesByDate, scheduledByDate));
    weekStart = addDays(weekStart, 7);
  }
  return rows;
}

/**
 * Builds the 7 Monday-to-Sunday day cells containing `anchor` and their weekly totals.
 * Every cell sets `inCurrentMonth: true` because Week view renders all 7 days equally.
 */
export function buildWeekDays(
  anchor: string,
  today: string,
  activities: readonly CalendarActivityRow[],
  calendar: TrainingCalendar,
): { days: CalendarDayCell[]; totals: CalendarTotalsSummary } {
  const weekStart = startOfIsoWeek(anchor);
  const activitiesByDate = groupActivitiesByDate(activities);
  const scheduledByDate = groupScheduledByDate(calendar);
  const row = buildWeekRow(weekStart, today, null, activitiesByDate, scheduledByDate);
  return { days: row.days, totals: row.totals };
}

function buildMiniDay(
  date: string,
  year: number,
  month: number,
  today: string,
  yearDaysByDate: ReadonlyMap<string, CalendarYearDay>,
  scheduledCounts: ReadonlyMap<string, number>,
): CalendarYearMiniDay {
  const parsed = parseIsoDate(date);
  const inMonth = parsed.year === year && parsed.month === month;
  if (!inMonth) {
    return {
      date,
      dayOfMonth: parsed.day,
      inMonth: false,
      isToday: false,
      activityCount: 0,
      sports: [],
      scheduledCount: 0,
    };
  }
  const summary = yearDaysByDate.get(date);
  return {
    date,
    dayOfMonth: parsed.day,
    inMonth: true,
    isToday: date === today,
    activityCount: summary?.activityCount ?? 0,
    sports: summary === undefined ? [] : [...summary.sports],
    scheduledCount: scheduledCounts.get(date) ?? 0,
  };
}

function buildMiniMonth(
  year: number,
  month: number,
  today: string,
  yearDaysByDate: ReadonlyMap<string, CalendarYearDay>,
  scheduledCounts: ReadonlyMap<string, number>,
): CalendarYearMiniMonth {
  const own = monthOwnRange(year, month);
  const gridStart = startOfIsoWeek(own.startDate);
  const gridEnd = endOfIsoWeek(own.endDate);
  const weeks: CalendarYearMiniDay[][] = [];
  let weekStart = gridStart;
  while (weekStart <= gridEnd) {
    const week: CalendarYearMiniDay[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      week.push(
        buildMiniDay(
          addDays(weekStart, offset),
          year,
          month,
          today,
          yearDaysByDate,
          scheduledCounts,
        ),
      );
    }
    weeks.push(week);
    weekStart = addDays(weekStart, 7);
  }
  return {
    year,
    month,
    name: MONTH_NAMES[month - 1] ?? '',
    weeks,
  };
}

/**
 * Builds 12 mini-month calendars (January to December, Monday to Sunday weeks) for Year view.
 * Out-of-month filler cells omit indicators and `isToday` so days never duplicate across months.
 */
export function buildYearGrid(
  year: number,
  today: string,
  yearDays: readonly CalendarYearDay[],
  calendar: TrainingCalendar,
): CalendarYearMiniMonth[] {
  const yearDaysByDate = new Map(yearDays.map((day) => [day.localDate, day]));
  const templateIds = new Set(calendar.templates.map((template) => template.id));
  const scheduledCounts = new Map<string, number>();
  for (const entry of calendar.entries) {
    if (!templateIds.has(entry.templateId)) continue;
    scheduledCounts.set(entry.date, (scheduledCounts.get(entry.date) ?? 0) + 1);
  }
  return Array.from({ length: 12 }, (_, index) =>
    buildMiniMonth(year, index + 1, today, yearDaysByDate, scheduledCounts),
  );
}

/**
 * Upcoming scheduled workouts on or after `fromDate` whose template exists, sorted by
 * `date ASC`, template name `ASC`, and entry id `ASC`.
 */
export function upcomingScheduledItems(
  calendar: TrainingCalendar,
  fromDate: string,
): ScheduledCalendarItem[] {
  parseIsoDate(fromDate);
  const templatesById = new Map(calendar.templates.map((template) => [template.id, template]));
  const items: ScheduledCalendarItem[] = [];
  for (const entry of calendar.entries) {
    if (entry.date < fromDate) continue;
    const template = templatesById.get(entry.templateId);
    if (template === undefined) continue;
    items.push({ entry, template });
  }
  return items.sort(compareScheduledItems);
}

/** Formats calendar duration totals in `h:mm`, showing `DASH` when zero or invalid. */
export function formatCalendarDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return DASH;
  return formatDuration(seconds);
}

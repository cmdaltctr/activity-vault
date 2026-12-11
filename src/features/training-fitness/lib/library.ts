// Table rows for the Gear and Weekly Reports tabs (task 5.3): units, dates and dashes.
import type { GearRow } from '../../../ipc/bindings/GearRow';
import type { WeeklyTrainingReportRow } from '../../../ipc/bindings/WeeklyTrainingReportRow';
import { formatDuration } from '../../../shared/lib/dates';
import { DASH, formatCalories, formatDistance, whole } from '../../../shared/lib/units';
import { formatCalendarDate } from '../../../shared/lib/health-range';

export interface GearTableRow extends Record<string, unknown> {
  id: string;
  name: string;
  type: string;
  makeModel: string;
  retired: boolean;
  since: string;
  until: string;
  distance: string;
  limit: string;
  activities: string;
  /** Reported distance as a share of the limit (1 = at the limit), or null without both. */
  progress: number | null;
}

/** The Gear tab's status filter. */
export type GearFilter = 'all' | 'active' | 'retired';

export interface WeeklyTableRow extends Record<string, unknown> {
  id: string;
  week: string;
  activities: string;
  distance: string;
  duration: string;
  calories: string;
}

const date = (iso: string | null): string => (iso === null ? DASH : formatCalendarDate(iso));
const count = (n: number | null): string => (n === null ? DASH : whole.format(n));
const share = (done: number | null, limit: number | null): number | null =>
  done === null || limit === null || limit <= 0 ? null : done / limit;
const text = (value: string | null): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/** Gear in the order vault-core sends it (active first). */
export function gearRows(gear: readonly GearRow[]): GearTableRow[] {
  return gear.map((item) => {
    const makeModel = [text(item.makeName), text(item.modelName)].filter((p) => p !== null);
    const joined = makeModel.length === 0 ? null : makeModel.join(' ');
    return {
      id: item.gearKey,
      name: text(item.displayName) ?? joined ?? 'Unnamed gear',
      type: text(item.gearType) ?? DASH,
      makeModel: joined ?? DASH,
      retired: item.retired,
      since: date(item.dateBegin),
      until: date(item.dateEnd),
      distance: formatDistance(item.reportedDistanceM),
      limit: formatDistance(item.maxDistanceM),
      activities: count(item.reportedActivities),
      progress: share(item.reportedDistanceM, item.maxDistanceM),
    };
  });
}

/** Gear with the chosen status, in the same order. */
export function filterGear(rows: readonly GearTableRow[], filter: GearFilter): GearTableRow[] {
  if (filter === 'all') return [...rows];
  const retired = filter === 'retired';
  return rows.filter((row) => row.retired === retired);
}

/** Weekly reports, newest week first. */
export function weeklyRows(reports: readonly WeeklyTrainingReportRow[]): WeeklyTableRow[] {
  return [...reports].reverse().map((week) => ({
    id: week.weekStartDate,
    week:
      week.weekEndDate === null
        ? formatCalendarDate(week.weekStartDate)
        : `${formatCalendarDate(week.weekStartDate)} – ${formatCalendarDate(week.weekEndDate)}`,
    activities: count(week.activityCount),
    distance: formatDistance(week.distanceM),
    duration: formatDuration(week.durationS),
    calories: formatCalories(week.calories),
  }));
}

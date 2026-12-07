// One activity list row as display text (spec activity-list: "List activities newest
// first", "Units"; spec appearance: "One colour per sport").
import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { formatDuration, formatLocalDate, formatLocalTime } from '../../../shared/lib/dates';
import { badgeVariant, sport, type SportBadge } from '../../../shared/lib/sports';
import { formatDistance, formatHeartRate } from '../../../shared/lib/units';

/** The text of one list row. Missing values are already a dash. */
export type ListRow = {
  id: number;
  date: string;
  time: string;
  sport: { name: string; badge: SportBadge };
  distance: string;
  duration: string;
  heartRate: string;
};

export { badgeVariant };

/**
 * Display text for one activity. The duration is the moving time, the value the totals
 * page adds up, so the list and the totals agree.
 */
export function toListRow(row: ActivityRow): ListRow {
  const { name, colour } = sport(row.sport);
  return {
    id: row.id,
    date: formatLocalDate(row.startTimeUtc, row.utcOffsetS),
    time: formatLocalTime(row.startTimeUtc, row.utcOffsetS),
    sport: { name, badge: badgeVariant(colour) },
    distance: formatDistance(row.distance),
    duration: formatDuration(row.movingTime),
    heartRate: formatHeartRate(row.avgHeartRate),
  };
}

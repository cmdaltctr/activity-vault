// One activity list row as display text (spec activity-list: "List activities newest
// first", "Units", "One row per multisport activity"; spec appearance: "One colour per sport").
import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import type { MultisportKind } from '../../../ipc/bindings/MultisportKind';
import { formatDuration, formatLocalDate, formatLocalTime } from '../../../shared/lib/dates';
import { badgeVariant, multisportName, sport, type SportBadge } from '../../../shared/lib/sports';
import { formatDistance, formatHeartRate } from '../../../shared/lib/units';
import type { LegGroup, ListEntry } from './group-rows';

/** The text of one list row. Missing values are already a dash. */
export type ListRow = {
  /** Unique table key: `a<activity id>`, or `g<first leg id>` for a multisport group. */
  key: string;
  /** The activity the row opens; `null` for a group, which expands instead. */
  id: number | null;
  date: string;
  time: string;
  sport: { name: string; badge: SportBadge };
  distance: string;
  duration: string;
  heartRate: string;
  /** On a lone leg of a multisport file, the kind's name for its badge. */
  multisport: string | null;
  /** A group's legs, in leg order. */
  children?: ListRow[];
};

export { badgeVariant };

/**
 * Display text for one activity. The duration is the moving time, the value the totals
 * page adds up, so the list and the totals agree. `kind` is set on a lone multisport leg.
 */
export function toListRow(row: ActivityRow, kind: MultisportKind | null = null): ListRow {
  const { name, colour } = sport(row.sport);
  return {
    key: `a${String(row.id)}`,
    id: row.id,
    date: formatLocalDate(row.startTimeUtc, row.utcOffsetS),
    time: formatLocalTime(row.startTimeUtc, row.utcOffsetS),
    sport: { name, badge: badgeVariant(colour) },
    distance: formatDistance(row.distance),
    duration: formatDuration(row.movingTime),
    heartRate: formatHeartRate(row.avgHeartRate),
    multisport: kind === null ? null : multisportName(kind),
  };
}

/** Display text for a multisport group: the kind's name, summed values, and its legs. */
function toGroupRow(group: LegGroup): ListRow {
  return {
    key: `g${String(group.firstLegId)}`,
    id: null,
    date: formatLocalDate(group.startTimeUtc, group.utcOffsetS),
    time: formatLocalTime(group.startTimeUtc, group.utcOffsetS),
    // A race is several sports, so the group's own badge is neutral.
    sport: { name: multisportName(group.kind), badge: 'neutral' },
    distance: formatDistance(group.distance),
    duration: formatDuration(group.movingTime),
    heartRate: formatHeartRate(group.avgHeartRate),
    multisport: null,
    children: group.legs.map((leg) => toListRow(leg)),
  };
}

/** Display rows for sorted, paged list entries. */
export function toListRows(entries: ListEntry[]): ListRow[] {
  return entries.map((entry) =>
    entry.type === 'group' ? toGroupRow(entry.group) : toListRow(entry.row, entry.kind),
  );
}

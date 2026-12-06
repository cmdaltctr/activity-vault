// Table rows for the totals page (spec activity-totals, "Month totals per sport"): one row
// per sport, every value already formatted, a dash for a missing value.
import type { SportTotals } from '../../../ipc/bindings/SportTotals';
import { formatDuration } from '../../../shared/lib/dates';
import { badgeVariant, sport, type SportBadge } from '../../../shared/lib/sports';
import { DASH, formatDistance, formatElevation } from '../../../shared/lib/units';

/** One table row. The index signature lets Astryx `Table` take it as a record. */
export interface TotalsRow {
  [column: string]: string;
  /** Sport key, unique in a period. */
  id: string;
  sport: string;
  badge: SportBadge;
  count: string;
  distance: string;
  movingTime: string;
  ascent: string;
}

const thousands = new Intl.NumberFormat('en-GB');

/**
 * Ascent is a dash when missing, and also when it is 0 m for a sport without distance:
 * a watch can record 0 m for yoga, and the spec shows a dash there. A sport that moved
 * keeps a real 0 m.
 */
function ascentCell({ ascent, distance }: SportTotals): string {
  if (ascent === 0 && (distance ?? 0) <= 0) return DASH;
  return formatElevation(ascent);
}

/** Rows sorted by the sport name the user sees. */
export function totalsRows(totals: SportTotals[]): TotalsRow[] {
  return totals
    .map((row) => {
      const info = sport(row.sport);
      return {
        id: row.sport,
        sport: info.name,
        badge: badgeVariant(info.colour),
        count: thousands.format(row.count),
        distance: formatDistance(row.distance),
        movingTime: formatDuration(row.movingTime),
        ascent: ascentCell(row),
      };
    })
    .sort((a, b) => a.sport.localeCompare(b.sport, 'en-GB'));
}

/** Aggregate totals across all sports in the selected period, or empty when none exist. */
export function periodSummary(totals: SportTotals[]): { label: string; value: string }[] {
  if (totals.length === 0) return [];
  let distance = 0;
  let movingTime = 0;
  let hasTime = false;
  let ascent = 0;
  let hasAscent = false;
  let count = 0;
  for (const row of totals) {
    count += row.count;
    if (row.distance !== null) distance += row.distance;
    if (row.movingTime !== null) {
      movingTime += row.movingTime;
      hasTime = true;
    }
    if (row.ascent !== null) {
      ascent += row.ascent;
      hasAscent = true;
    }
  }
  const showAscent = hasAscent && (ascent > 0 || distance > 0) ? ascent : null;
  return [
    { label: 'Distance', value: formatDistance(distance) },
    { label: 'Moving time', value: formatDuration(hasTime ? movingTime : null) },
    { label: 'Activities', value: thousands.format(count) },
    { label: 'Ascent', value: formatElevation(showAscent) },
  ];
}

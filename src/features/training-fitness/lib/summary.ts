// Summary tiles and labels for the Training & Fitness page (task 3.3). Pure, so the
// numbers are tested without React.
import type { TrainingFitnessSummary } from '../../../ipc/bindings/TrainingFitnessSummary';
import type { TrainingLoadPoint } from '../../../ipc/bindings/TrainingLoadPoint';
import { sportName } from '../../../shared/lib/sports';
import { DASH, oneDecimal, whole } from '../../../shared/lib/units';
import { formatCalendarDate } from '../../../shared/lib/health-range';

/** The sport key vault-core uses for values Garmin did not tie to one sport. */
const ANY_SPORT = 'all';

/** Where a weekly load sits against Garmin's optimal load tunnel. */
export type LoadZone = 'low' | 'optimal' | 'high';

interface SummaryTile {
  label: string;
  value: string;
  detail: string;
  zone: LoadZone | null;
}

/** A sport key as a name; `null` and `all` are "All sports". */
export function sportLabel(key: string | null): string {
  return key === null || key === ANY_SPORT ? 'All sports' : sportName(key);
}

/** Garmin's status text in plain words: `NO_STATUS` is "No status", `7` "Status code 7". */
export function statusLabel(status: string | null): string {
  const text = status?.trim() ?? '';
  if (text === '') return DASH;
  if (/^\d+$/.test(text)) return `Status code ${text}`;
  const words = text.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The load's place against the tunnel; `null` without a load or a whole tunnel. */
export function loadZone(point: TrainingLoadPoint | null): LoadZone | null {
  if (point === null || point.tunnelMin === null || point.tunnelMax === null) return null;
  if (point.weeklyLoad < point.tunnelMin) return 'low';
  if (point.weeklyLoad > point.tunnelMax) return 'high';
  return 'optimal';
}

function withDate(prefix: string | null, date: string): string {
  const day = formatCalendarDate(date);
  return prefix === null ? day : `${prefix}, ${day}`;
}

function loadTile(load: TrainingLoadPoint | null): SummaryTile {
  const label = 'Weekly Load vs Tunnel';
  if (load === null) return { label, value: DASH, detail: DASH, zone: null };
  const tunnel =
    load.tunnelMin === null || load.tunnelMax === null
      ? null
      : `Optimal ${whole.format(load.tunnelMin)}–${whole.format(load.tunnelMax)}`;
  return {
    label,
    value: whole.format(load.weeklyLoad),
    detail: withDate(tunnel, load.date),
    zone: loadZone(load),
  };
}

/** The four headline tiles, each a dash when Garmin sent nothing. */
export function summaryTiles(summary: TrainingFitnessSummary): SummaryTile[] {
  const { latestVo2Max: vo2, latestFitnessAge: age, latestStatus: status } = summary;
  return [
    {
      label: 'VO2 Max',
      value: vo2 === null ? DASH : oneDecimal.format(vo2.value),
      detail: vo2 === null ? DASH : withDate(sportLabel(vo2.sport), vo2.date),
      zone: null,
    },
    {
      label: 'Fitness Age',
      value: age === null ? DASH : whole.format(age.age),
      detail: age === null ? DASH : withDate(age.description, age.date),
      zone: null,
    },
    {
      label: 'Training Status',
      value: status === null ? DASH : statusLabel(status.status),
      detail: status === null ? DASH : withDate(null, status.date),
      zone: null,
    },
    loadTile(summary.latestLoad),
  ];
}

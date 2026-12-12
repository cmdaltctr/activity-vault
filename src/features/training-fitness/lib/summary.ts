// Summary tiles and labels for the Training & Fitness page (task 3.3). Pure, so the
// numbers are tested without React.
import type { TrainingFitnessSummary } from '../../../ipc/bindings/TrainingFitnessSummary';
import type { Sex } from '../../../ipc/bindings/Sex';
import type { TrainingLoadPoint } from '../../../ipc/bindings/TrainingLoadPoint';
import { sportName } from '../../../shared/lib/sports';
import { DASH, oneDecimal, whole } from '../../../shared/lib/units';
import { formatCalendarDate } from '../../../shared/lib/health-range';
import { ageInYear, type Vo2Rating, vo2Band, vo2Rating } from './vo2-rating';

/** The sport key vault-core uses for values Garmin did not tie to one sport. */
const ANY_SPORT = 'all';

/** Where a weekly load sits against Garmin's optimal load tunnel. */
export type LoadZone = 'low' | 'optimal' | 'high';

/** Each load zone's badge and plain meaning, for the tile and its "i". */
export const ZONE_BADGE: Record<
  LoadZone,
  { label: string; variant: 'warning' | 'success' | 'error'; meaning: string }
> = {
  low: {
    label: 'Below tunnel',
    variant: 'warning',
    meaning: 'Less than your optimal range. Fine for a rest week, but fitness may slip.',
  },
  optimal: {
    label: 'In tunnel',
    variant: 'success',
    meaning: 'The right amount of training to keep improving.',
  },
  high: {
    label: 'Above tunnel',
    variant: 'error',
    meaning: 'More than optimal. A higher risk of fatigue or injury if it continues.',
  },
};

/** A VO2 Max rating and the table row it came from. */
export interface Vo2TileRating {
  rating: Vo2Rating;
  sex: Sex;
  /** Age in the reading's year, which picks the table row. */
  age: number;
}

interface SummaryTile {
  kind: 'vo2' | 'fitness-age' | 'status' | 'load';
  label: string;
  value: string;
  detail: string;
  zone: LoadZone | null;
  vo2: Vo2TileRating | null;
}

/** The profile's sex and birth year, used only to rate VO2 Max. */
export interface FitnessDetails {
  sex: Sex | null;
  birthYear: number | null;
}

function rateVo2(
  vo2: TrainingFitnessSummary['latestVo2Max'],
  person: FitnessDetails | undefined,
): Vo2TileRating | null {
  if (vo2 === null || person?.sex == null || person.birthYear == null) return null;
  const age = ageInYear(person.birthYear, vo2.date);
  return { rating: vo2Rating(vo2.value, vo2Band(person.sex, age)), sex: person.sex, age };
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
  if (load === null)
    return { kind: 'load', label, value: DASH, detail: NO_READING, zone: null, vo2: null };
  const tunnel =
    load.tunnelMin === null || load.tunnelMax === null
      ? null
      : `Optimal ${whole.format(load.tunnelMin)}–${whole.format(load.tunnelMax)}`;
  return {
    kind: 'load',
    label,
    value: whole.format(load.weeklyLoad),
    detail: withDate(tunnel, load.date),
    zone: loadZone(load),
    vo2: null,
  };
}

/** The detail line of a tile whose period has no reading. */
const NO_READING = 'No reading in this period';

/** The four headline tiles, each a dash when the period has no reading. */
export function summaryTiles(
  summary: TrainingFitnessSummary,
  person?: FitnessDetails,
): SummaryTile[] {
  const { latestVo2Max: vo2, latestFitnessAge: age, latestStatus: status } = summary;
  return [
    {
      kind: 'vo2',
      label: 'VO2 Max',
      value: vo2 === null ? DASH : oneDecimal.format(vo2.value),
      detail: vo2 === null ? NO_READING : withDate(sportLabel(vo2.sport), vo2.date),
      zone: null,
      vo2: rateVo2(vo2, person),
    },
    {
      kind: 'fitness-age',
      label: 'Fitness Age',
      value: age === null ? DASH : whole.format(age.age),
      detail: age === null ? NO_READING : withDate(age.description, age.date),
      zone: null,
      vo2: null,
    },
    {
      kind: 'status',
      label: 'Training Status',
      value: status === null ? DASH : statusLabel(status.status),
      detail: status === null ? NO_READING : withDate(null, status.date),
      zone: null,
      vo2: null,
    },
    loadTile(summary.latestLoad),
  ];
}

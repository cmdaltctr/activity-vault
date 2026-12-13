// Pure builder for completed-activity chips in Month and Week views: one chip per single-session
// activity, and one chip per multisport activity (add-multisport-activities D9).
import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { MultisportKind } from '../../../ipc/bindings/MultisportKind';
import { multisportName, sport, sportName } from '../../../shared/lib/sports';
import { formatDistance, formatPoolDistance } from '../../../shared/lib/units';

/** Sport key a multisport chip takes its (neutral) accent from. */
const MULTISPORT_SPORT_KEY = 'multisport';

/** One completed-activity chip on a calendar day. */
export interface CalendarActivityChip {
  /** Activity the chip opens: its own id, or the first leg of a multisport activity. */
  openId: number;
  /** The sport's name, or the multisport kind's ("Triathlon"). */
  name: string;
  /** Sport key for the accent colour; `multisport` (neutral) on a multisport chip. */
  sport: string;
  /** The multisport kind; `null` on a single-session chip. */
  multisport: MultisportKind | null;
  /** Local date of the first leg present. */
  localDate: string;
  startTimeUtc: number;
  utcOffsetS: number;
  /** Metres; summed over the legs present, `null` when none has a distance. */
  distance: number | null;
  /** Moving time (else elapsed) for one activity; whole elapsed time over the legs present. */
  durationS: number;
  /** Kilocalories; summed over the legs present, `null` when none has calories. */
  calories: number | null;
}

/** Duration of one activity for chips and totals: moving time when recorded, else elapsed time. */
export function activityDurationSeconds(row: CalendarActivityRow): number {
  return row.movingTime ?? row.elapsedTime ?? 0;
}

function addPresent(total: number | null, value: number | null): number | null {
  return value === null ? total : (total ?? 0) + value;
}

function singleChip(row: CalendarActivityRow): CalendarActivityChip {
  return {
    openId: row.id,
    name: sportName(row.sport),
    sport: row.sport,
    multisport: null,
    localDate: row.localDate,
    startTimeUtc: row.startTimeUtc,
    utcOffsetS: row.utcOffsetS,
    distance: row.distance,
    durationS: activityDurationSeconds(row),
    calories: row.calories,
  };
}

/** Adds one leg to the chip of its file: sums, and moves the start to the earliest leg present. */
function addLeg(
  chip: CalendarActivityChip,
  leg: CalendarActivityRow,
  sessionIndex: number,
  firstIndex: number,
): void {
  if (sessionIndex < firstIndex) {
    chip.localDate = leg.localDate;
    chip.startTimeUtc = leg.startTimeUtc;
    chip.utcOffsetS = leg.utcOffsetS;
  }
  chip.distance = addPresent(chip.distance, leg.distance);
  chip.durationS += leg.elapsedTime ?? leg.movingTime ?? 0;
  chip.calories = addPresent(chip.calories, leg.calories);
}

/**
 * Turns calendar rows into chips sorted by start time. Legs sharing a `firstLegId` become one
 * chip, summed over every leg given (transitions included), on leg 0's local date, or the
 * earliest leg's when leg 0 is missing. The calendar command sends every leg of a file with a
 * leg in the range, so a race that crosses the range edge still gets one whole chip; the
 * caller shows a chip only when its date is on screen (D9).
 */
export function buildActivityChips(rows: readonly CalendarActivityRow[]): CalendarActivityChip[] {
  const chips: CalendarActivityChip[] = [];
  const files = new Map<number, { chip: CalendarActivityChip; firstIndex: number }>();
  for (const row of rows) {
    const ref = row.multisport;
    if (ref === null) {
      chips.push(singleChip(row));
      continue;
    }
    let file = files.get(ref.firstLegId);
    if (file === undefined) {
      const chip: CalendarActivityChip = {
        ...singleChip(row),
        openId: ref.firstLegId,
        name: multisportName(ref.kind),
        sport: MULTISPORT_SPORT_KEY,
        multisport: ref.kind,
        distance: null,
        durationS: 0,
        calories: null,
      };
      file = { chip, firstIndex: ref.sessionIndex };
      files.set(ref.firstLegId, file);
      chips.push(chip);
    }
    addLeg(file.chip, row, ref.sessionIndex, file.firstIndex);
    file.firstIndex = Math.min(file.firstIndex, ref.sessionIndex);
  }
  return chips.sort((a, b) => a.startTimeUtc - b.startTimeUtc || a.openId - b.openId);
}

/**
 * Distance text for a chip: pool metres for a pool swim, kilometres otherwise. A single chip
 * with no distance shows none (`null`); a multisport chip shows a dash.
 */
export function chipDistanceText(chip: CalendarActivityChip): string | null {
  if (chip.multisport !== null) return formatDistance(chip.distance);
  if (chip.distance === null || chip.distance <= 0) return null;
  return sport(chip.sport).speed === 'swim_pace'
    ? formatPoolDistance(chip.distance)
    : formatDistance(chip.distance);
}

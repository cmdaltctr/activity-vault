// Groups the legs of one multisport file into one list entry (add-multisport-activities D9,
// task 7.7; spec activity-list "One row per multisport activity"). Pure: the list is not
// paged by vault-core, so the UI groups before it sorts and pages.
import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import type { MultisportKind } from '../../../ipc/bindings/MultisportKind';
import type { MultisportRef } from '../../../ipc/bindings/MultisportRef';

/** A row that is one leg of a multisport file. */
type Leg = ActivityRow & { multisport: MultisportRef };

function isLeg(row: ActivityRow): row is Leg {
  return row.multisport !== null;
}

/** Two or more legs of one file that are in the result, with their summed values. */
export interface LegGroup {
  kind: MultisportKind;
  /** Id of the file's leg 0, whether or not a filter left it in. */
  firstLegId: number;
  /** The legs present, in leg order. */
  legs: ActivityRow[];
  /** Id of the first leg present: a stable tie-break when sorting. */
  id: number;
  /** Start of the first leg present. */
  startTimeUtc: number;
  utcOffsetS: number;
  /** Sum over the legs present, transitions included; `null` when no leg has a value. */
  distance: number | null;
  movingTime: number | null;
  elapsedTime: number | null;
  ascent: number | null;
  /** Average weighted by elapsed time over the legs that have both. */
  avgHeartRate: number | null;
}

/**
 * One row of the list before sorting: an activity, or a multisport group. `kind` is set on an
 * activity that is the only leg of its file in the result, so it can show a kind badge.
 */
export type ListEntry =
  | { type: 'activity'; row: ActivityRow; kind: MultisportKind | null }
  | { type: 'group'; group: LegGroup };

/** Sum of the values legs have; `null` when none has one. */
function sumPresent(values: (number | null)[]): number | null {
  let total: number | null = null;
  for (const value of values) {
    if (value !== null) total = (total ?? 0) + value;
  }
  return total;
}

function weightedHeartRate(legs: ActivityRow[]): number | null {
  let beats = 0;
  let seconds = 0;
  for (const { avgHeartRate, elapsedTime } of legs) {
    if (avgHeartRate === null || elapsedTime === null) continue;
    beats += avgHeartRate * elapsedTime;
    seconds += elapsedTime;
  }
  return seconds > 0 ? beats / seconds : null;
}

/** The group of two or more legs of one file; `null` for fewer. */
function toGroup(legs: Leg[]): LegGroup | null {
  const ordered = [...legs].sort((a, b) => a.multisport.sessionIndex - b.multisport.sessionIndex);
  const [first, second] = ordered;
  if (first === undefined || second === undefined) return null;
  const { kind, firstLegId } = first.multisport;
  return {
    kind,
    firstLegId,
    legs: ordered,
    id: first.id,
    startTimeUtc: first.startTimeUtc,
    utcOffsetS: first.utcOffsetS,
    distance: sumPresent(ordered.map((row) => row.distance)),
    movingTime: sumPresent(ordered.map((row) => row.movingTime)),
    elapsedTime: sumPresent(ordered.map((row) => row.elapsedTime)),
    ascent: sumPresent(ordered.map((row) => row.ascent)),
    avgHeartRate: weightedHeartRate(ordered),
  };
}

/** The groups of the files with two or more legs present, keyed by the file's first leg id. */
function groupsByFile(rows: readonly ActivityRow[]): Map<number, LegGroup> {
  const files = new Map<number, Leg[]>();
  for (const row of rows) {
    if (!isLeg(row)) continue;
    const legs = files.get(row.multisport.firstLegId);
    if (legs === undefined) files.set(row.multisport.firstLegId, [row]);
    else legs.push(row);
  }
  const groups = new Map<number, LegGroup>();
  for (const [firstLegId, legs] of files) {
    const group = toGroup(legs);
    if (group !== null) groups.set(firstLegId, group);
  }
  return groups;
}

/**
 * Turns list rows into list entries. Legs of one file form one group when two or more are
 * present; the group takes the place of its first present leg (lowest leg index), and the
 * other legs leave the list. Every other row stays where it was.
 */
export function groupRows(rows: readonly ActivityRow[]): ListEntry[] {
  const groups = groupsByFile(rows);
  const entries: ListEntry[] = [];
  for (const row of rows) {
    const ref = row.multisport;
    const group = ref === null ? undefined : groups.get(ref.firstLegId);
    if (group === undefined) {
      entries.push({ type: 'activity', row, kind: ref?.kind ?? null });
    } else if (group.id === row.id) {
      entries.push({ type: 'group', group });
    }
  }
  return entries;
}

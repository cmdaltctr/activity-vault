// Text for "Restore activities to watch" (spec watch-backup, "Restore activities"). Each leg
// of a multisport file is its own row, but the watch gets the whole file, once
// (add-multisport-activities D7): the option says which leg it is, and the result says when
// several selected legs shared one file.
import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { formatLocalDate } from '../../../shared/lib/dates';
import { multisportName, sportName } from '../../../shared/lib/sports';
import { formatDistance } from '../../../shared/lib/units';

/** "2 Mar 2024 · Cycling · 40.0 km", plus " · Triathlon, leg 3 of 5" for a leg. */
export function restoreOptionLabel(row: ActivityRow): string {
  const base = `${formatLocalDate(row.startTimeUtc, row.utcOffsetS)} · ${sportName(row.sport)} · ${formatDistance(row.distance)}`;
  const { multisport } = row;
  if (multisport === null) return base;
  return `${base} · ${multisportName(multisport.kind)}, leg ${String(multisport.sessionIndex + 1)} of ${String(multisport.legCount)}`;
}

/**
 * A note for the restore result when two or more selected activities are legs of one file,
 * which the watch gets once; `null` when no file had more than one selected leg.
 */
export function sharedFileNote(
  rows: readonly ActivityRow[],
  selectedIds: readonly number[],
): string | null {
  const selected = new Set(selectedIds);
  const legsPerFile = new Map<number, number>();
  for (const row of rows) {
    if (row.multisport === null || !selected.has(row.id)) continue;
    const file = row.multisport.firstLegId;
    legsPerFile.set(file, (legsPerFile.get(file) ?? 0) + 1);
  }
  const shared = [...legsPerFile.values()].filter((legs) => legs > 1);
  if (shared.length === 0) return null;
  const legs = String(shared.reduce((sum, count) => sum + count, 0));
  if (shared.length === 1) {
    return `${legs} selected activities were legs of one file, so that file counts once.`;
  }
  return `${legs} selected activities were legs of ${String(shared.length)} files, so each file counts once.`;
}

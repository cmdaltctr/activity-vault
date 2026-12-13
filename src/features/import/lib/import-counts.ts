// The counts an import shows at the end, and the words for its progress and summary (spec
// activity-import, "Import progress and summary" and "Damaged files do not stop an import").
import type { ImportPlan } from '../../../ipc/bindings/ImportPlan';
import type { SaveOutcome } from '../../../ipc/bindings/SaveOutcome';
import type { FileResult } from '../../../shared/lib/fit/process-file';

/** A file that could not be imported, and why. `name` is the file name only. */
interface FileFailure {
  name: string;
  reason: string;
}

export interface ImportCounts {
  /** Files imported. */
  imported: number;
  /**
   * The imported files that are FIT activity files (one or more legs). Monitoring and Garmin
   * Connect JSON files are imported but are not activity files.
   */
  activityFiles: number;
  /**
   * Activities stored from the imported files: one per session (leg), so a triathlon file
   * adds five; monitoring and Garmin Connect JSON files add none (design D5).
   */
  activities: number;
  /** Files already seen (found while scanning) plus files Rust reported as duplicates. */
  duplicates: number;
  notActivity: number;
  failed: FileFailure[];
  /** Unsafe zip entries that were not extracted. */
  skippedEntries: number;
}

/** Why a file listed in `plan.unreadableFiles` failed. */
const UNREADABLE_REASON = 'The file could not be read.';

/**
 * The counts before the first file: the scan already found the duplicate files, and the
 * files it could not read (spec activity-import, "Damaged files do not stop an import").
 */
export function startCounts(plan: ImportPlan): ImportCounts {
  return {
    imported: 0,
    activityFiles: 0,
    activities: 0,
    duplicates: plan.duplicateFiles,
    notActivity: 0,
    failed: plan.unreadableFiles.map((name) => ({ name, reason: UNREADABLE_REASON })),
    skippedEntries: plan.skippedEntries,
  };
}

/** Lists a file as failed. */
export function addFailure(counts: ImportCounts, name: string, reason: string): ImportCounts {
  return { ...counts, failed: [...counts.failed, { name, reason }] };
}

/** Adds what happened to one file. */
export function addResult(
  counts: ImportCounts,
  name: string,
  result: FileResult<SaveOutcome>,
): ImportCounts {
  if (result.kind === 'damaged') return addFailure(counts, name, result.reason);
  if (result.kind === 'not_activity') return { ...counts, notActivity: counts.notActivity + 1 };
  if (result.outcome === 'imported') {
    return {
      ...counts,
      imported: counts.imported + 1,
      activityFiles: counts.activityFiles + (result.activities > 0 ? 1 : 0),
      activities: counts.activities + result.activities,
    };
  }
  return { ...counts, duplicates: counts.duplicates + 1 };
}

/**
 * "3 imported", plus a note only when a multisport file made the activities differ from the
 * activity files (design D5): "1 imported (5 activities)". When other files (daily tracking,
 * Garmin Connect) came too, the note names the activity files, so "7 imported (7 activities
 * from 3 activity files)" never reads as if every file held one activity.
 */
function importedText({ imported, activityFiles, activities }: ImportCounts): string {
  const files = `${String(imported)} imported`;
  if (activities === activityFiles) return files;
  // Every activity file holds at least one activity, so here there are two or more.
  const stored = `${String(activities)} activities`;
  if (activityFiles === imported) return `${files} (${stored})`;
  const from = `${String(activityFiles)} ${activityFiles === 1 ? 'activity file' : 'activity files'}`;
  return `${files} (${stored} from ${from})`;
}

/**
 * For example "1 imported, 72 already saved" or "1 imported (5 activities)" (hides zero counts
 * unless all are zero).
 */
export function summaryText(counts: ImportCounts): string {
  const parts: string[] = [];
  if (counts.imported > 0) parts.push(importedText(counts));
  if (counts.duplicates > 0) parts.push(`${String(counts.duplicates)} already saved`);
  if (counts.notActivity > 0) parts.push(`${String(counts.notActivity)} not an activity`);
  if (counts.failed.length > 0) parts.push(`${String(counts.failed.length)} failed`);
  return parts.length > 0 ? parts.join(', ') : '0 imported';
}

/** Progress while hashing. Before the first count the total is not known yet. */
export function scanText(done: number, total: number): string {
  if (total === 0) return 'Looking for activity files';
  return `Reading ${String(done)} of ${String(total)} files`;
}

/** Progress while importing the new files. */
export function progressText(done: number, total: number): string {
  return `Importing ${String(done)} of ${String(total)} files`;
}

/** A note about unsafe zip entries, or `null` when there were none. */
export function skippedEntriesText(count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? '1 unsafe zip entry was skipped.'
    : `${String(count)} unsafe zip entries were skipped.`;
}

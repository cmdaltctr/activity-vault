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
  imported: number;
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
  if (result.outcome === 'imported') return { ...counts, imported: counts.imported + 1 };
  return { ...counts, duplicates: counts.duplicates + 1 };
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** For example "72 imported, 0 duplicates, 0 not an activity, 0 failed". */
export function summaryText(counts: ImportCounts): string {
  return [
    `${String(counts.imported)} imported`,
    plural(counts.duplicates, 'duplicate', 'duplicates'),
    `${String(counts.notActivity)} not an activity`,
    `${String(counts.failed.length)} failed`,
  ].join(', ');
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

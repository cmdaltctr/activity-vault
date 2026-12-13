// The rebuild loop (task 5.8, design D13, ADR-010): begin, then for each archived file read,
// decode and insert or skip it, then commit. The UI drives the loop because the UI decodes
// FIT files. Any failure or a cancel calls `abortRebuild`, so the old database stays in use
// and no partial database is left (spec activity-import, "Rebuild fails"). An archived file
// that no longer matches its checksum is the one read failure that does not stop the loop:
// it is recorded as damaged, so one bad file cannot lock a profile that needs a rebuild.
// Garmin Connect JSON files (`fileKinds[index] === 'json'`) are parsed and stored by Rust
// with `insertRebuiltJson` (ADR-017), with the same damaged-copy rule.
// `commitRebuild` runs only after every file went through.
import type { ArchiveKind } from '../../../ipc/bindings/ArchiveKind';
import type { RebuildCounts } from '../../../ipc/bindings/RebuildCounts';
import { INTERNAL_KIND, IpcError } from '../../../ipc/invoke';
import {
  ARCHIVE_DAMAGED_KIND,
  PROFILE_CLOSED_KIND,
  abortRebuild,
  beginRebuild,
  commitRebuild,
  insertRebuiltFile,
  insertRebuiltJson,
  insertRebuiltMonitoring,
  readRebuildFile,
  skipRebuiltFile,
} from '../../../ipc/rebuild';
import { processFile } from '../../../shared/lib/fit/process-file';

export interface RebuildProgress {
  /** Files handled so far. */
  done: number;
  total: number;
}

export type RebuildOutcome =
  | { kind: 'done'; counts: RebuildCounts }
  | { kind: 'cancelled' }
  | {
      kind: 'failed';
      message: string;
      /**
       * True when the profile may now be closed: the commit failed and Rust could not open
       * the old database again, or the clean-up after a failure failed. The app then shows
       * the picker.
       */
      profileClosed: boolean;
    };

/** The fields of a profile the rebuild needs. */
interface RebuildTarget {
  id: string;
  /** Decodes files that hold no local time (design D3). */
  timeZone: string;
}

const FAILED_MESSAGE = 'The rebuild stopped. The old database is still in use.';

/** Only an `IpcError` carries a message written for the user. */
function messageOf(error: unknown): string {
  return error instanceof IpcError ? error.message : FAILED_MESSAGE;
}

/**
 * Commit failures after which the profile may be closed. Any other kind means Rust kept the
 * old database open if it was open.
 */
const CLOSED_AFTER_COMMIT = new Set([PROFILE_CLOSED_KIND, INTERNAL_KIND]);

function isArchiveDamaged(error: unknown): boolean {
  return error instanceof IpcError && error.kind === ARCHIVE_DAMAGED_KIND;
}

/** Decodes one FIT file in the UI, then inserts or skips it. */
async function handleFit(sessionId: string, index: number, timeZone: string): Promise<void> {
  await processFile(
    {
      read: () => readRebuildFile(sessionId, index),
      save: (activities) => insertRebuiltFile(sessionId, index, activities),
      saveMonitoring: (parsed) => insertRebuiltMonitoring(sessionId, index, parsed),
      skip: (status) => skipRebuiltFile(sessionId, index, status),
    },
    timeZone,
  );
}

/** Handles one file. An archived file that fails its checksum is recorded as damaged. */
async function handleFile(
  sessionId: string,
  index: number,
  kind: ArchiveKind,
  timeZone: string,
): Promise<void> {
  try {
    if (kind === 'json') await insertRebuiltJson(sessionId, index);
    else await handleFit(sessionId, index, timeZone);
  } catch (error: unknown) {
    if (!isArchiveDamaged(error)) throw error;
    await skipRebuiltFile(sessionId, index, 'damaged');
  }
}

/** Handles each file in turn. Resolves `false` when the user cancelled part way. */
async function handleAll(
  sessionId: string,
  { total, kinds, target, signal, onProgress }: LoopInput,
): Promise<boolean> {
  for (let index = 0; index < total; index += 1) {
    if (signal.aborted) return false;
    await handleFile(sessionId, index, kinds[index] ?? 'fit', target.timeZone);
    onProgress({ done: index + 1, total });
  }
  return !signal.aborted;
}

interface LoopInput {
  total: number;
  /** The kind of each file, by index. */
  kinds: ArchiveKind[];
  target: RebuildTarget;
  signal: AbortSignal;
  onProgress: (progress: RebuildProgress) => void;
}

/** Throws the database away. Resolves to the failure when the clean-up itself fails. */
async function abandon(sessionId: string): Promise<unknown> {
  try {
    await abortRebuild(sessionId);
    return null;
  } catch (error: unknown) {
    return error;
  }
}

/**
 * Runs one rebuild of `target`. `signal` cancels it after the current file; the caller
 * aborts it when the user cancels or leaves the page. Never rejects.
 */
export async function runRebuild(
  target: RebuildTarget,
  signal: AbortSignal,
  onProgress: (progress: RebuildProgress) => void,
): Promise<RebuildOutcome> {
  let start;
  try {
    start = await beginRebuild(target.id);
  } catch (error: unknown) {
    return { kind: 'failed', message: messageOf(error), profileClosed: false };
  }
  onProgress({ done: 0, total: start.total });
  let finished: boolean;
  try {
    const input = { total: start.total, kinds: start.fileKinds, target, signal, onProgress };
    finished = await handleAll(start.sessionId, input);
  } catch (error: unknown) {
    const cleanUp = await abandon(start.sessionId);
    return { kind: 'failed', message: messageOf(error), profileClosed: cleanUp !== null };
  }
  if (!finished) {
    const cleanUp = await abandon(start.sessionId);
    if (cleanUp === null) return { kind: 'cancelled' };
    return { kind: 'failed', message: messageOf(cleanUp), profileClosed: true };
  }
  try {
    return { kind: 'done', counts: await commitRebuild(start.sessionId) };
  } catch (error: unknown) {
    // Rust already ended the session and deleted the new database: nothing to abort.
    const profileClosed = !(error instanceof IpcError) || CLOSED_AFTER_COMMIT.has(error.kind);
    return { kind: 'failed', message: messageOf(error), profileClosed };
  }
}

/**
 * The result rows after a rebuild, in the order the user reads them (design D5). Rust counts
 * each file read in exactly one of the file rows, so the rows from "Activity files stored" to
 * "Files with no activity" add up to "Original files read". "Activities stored" counts legs
 * (a triathlon file adds five), so it comes last, on its own line, outside the sum.
 */
export function rebuildRows(counts: RebuildCounts): { label: string; value: number }[] {
  return [
    { label: 'Original files read', value: counts.filesRead },
    { label: 'Activity files stored', value: counts.activityFilesStored },
    { label: 'Monitoring files stored', value: counts.monitoringStored },
    { label: 'Garmin Connect files stored', value: counts.jsonStored },
    { label: 'Duplicates skipped', value: counts.duplicatesSkipped },
    { label: 'Damaged files', value: counts.damaged },
    { label: 'Files with no activity', value: counts.notActivity },
    { label: 'Activities stored', value: counts.activitiesStored },
  ];
}

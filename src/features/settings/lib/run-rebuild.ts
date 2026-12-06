// The rebuild loop (task 5.8, design D13, ADR-010): begin, then for each archived file read,
// decode and insert or skip it, then commit. The UI drives the loop because the UI decodes
// FIT files. Any failure or a cancel calls `abortRebuild`, so the old database stays in use
// and no partial database is left (spec activity-import, "Rebuild fails"). `commitRebuild`
// runs only after every file went through.
import type { RebuildCounts } from '../../../ipc/bindings/RebuildCounts';
import { IpcError } from '../../../ipc/invoke';
import {
  abortRebuild,
  beginRebuild,
  commitRebuild,
  insertRebuiltFile,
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
       * True when the profile may now be closed: the commit failed (Rust closes the profile
       * before the swap) or the clean-up after a failure failed. The app then shows the picker.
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

/** Handles each file in turn. Resolves `false` when the user cancelled part way. */
async function handleAll(
  sessionId: string,
  { total, target, signal, onProgress }: LoopInput,
): Promise<boolean> {
  for (let index = 0; index < total; index += 1) {
    if (signal.aborted) return false;
    await processFile(
      {
        read: () => readRebuildFile(sessionId, index),
        save: (parsed) => insertRebuiltFile(sessionId, index, parsed),
        skip: (status) => skipRebuiltFile(sessionId, index, status),
      },
      target.timeZone,
    );
    onProgress({ done: index + 1, total });
  }
  return !signal.aborted;
}

interface LoopInput {
  total: number;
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
    finished = await handleAll(start.sessionId, { total: start.total, target, signal, onProgress });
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
    return { kind: 'failed', message: messageOf(error), profileClosed: true };
  }
}

/** The result rows after a rebuild, in the order the user reads them. */
export function rebuildRows(counts: RebuildCounts): { label: string; value: number }[] {
  return [
    { label: 'Original files read', value: counts.filesRead },
    { label: 'Activities stored', value: counts.activitiesStored },
    { label: 'Duplicates skipped', value: counts.duplicatesSkipped },
    { label: 'Damaged files', value: counts.damaged },
    { label: 'Files with no activity', value: counts.notActivity },
  ];
}

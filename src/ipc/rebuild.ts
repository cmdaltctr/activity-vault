/**
 * Typed wrappers for the rebuild commands (task 5.8, design D13).
 * Rust: `src-tauri/src/commands/rebuild.rs`.
 *
 * The UI drives the loop: `beginRebuild`, then for each index `0..total`
 * `readRebuildFile`, decode, and `insertRebuiltFile` or `skipRebuiltFile`, then
 * `commitRebuild`, or `abortRebuild` on an error or a cancel. An index whose
 * `fileKinds` entry is `json` goes to `insertRebuiltJson` instead (ADR-017). Every call rejects with an
 * `IpcError`.
 */
import type { JsonImportResult } from './bindings/JsonImportResult';
import type { ParsedActivity } from './bindings/ParsedActivity';
import type { ParsedMonitoring } from './bindings/ParsedMonitoring';
import type { RebuildCounts } from './bindings/RebuildCounts';
import type { RebuildStart } from './bindings/RebuildStart';
import type { SaveOutcome } from './bindings/SaveOutcome';
import type { SkipStatus } from './import';
import { invokeTyped } from './invoke';

/**
 * `kind` from `readRebuildFile` when the archived file no longer matches its checksum. The
 * file is left as it is; the rebuild records it as damaged and goes on.
 */
export const ARCHIVE_DAMAGED_KIND = 'archive_damaged';

/**
 * `kind` from `commitRebuild` when the swap failed and the profile, open before, could not
 * be opened again. Any other `io`, `sqlite` or `invalid_input` failure leaves the old
 * database open if it was open.
 */
export const PROFILE_CLOSED_KIND = 'profile_closed';

/**
 * Starts a rebuild of profile `id`. The profile is closed until the rebuild ends. Rejects
 * with kind `update_pending` once an update is queued.
 */
export function beginRebuild(id: string): Promise<RebuildStart> {
  return invokeTyped('begin_rebuild', { id });
}

/**
 * The bytes of archived file `index`, for the decoder. Rejects with kind
 * `ARCHIVE_DAMAGED_KIND` when the file no longer matches its checksum.
 */
export function readRebuildFile(sessionId: string, index: number): Promise<ArrayBuffer> {
  return invokeTyped('read_rebuild_file', { sessionId, index });
}

/**
 * Stores the activities of archived file `index`, one per session (leg) in start-time order,
 * in the new database. A single-session file sends a list of one.
 */
export function insertRebuiltFile(
  sessionId: string,
  index: number,
  activities: ParsedActivity[],
): Promise<SaveOutcome> {
  return invokeTyped('insert_rebuilt_file', { sessionId, index, activities });
}

/** Stores the parsed monitoring data of archived file `index` in the new database. */
export function insertRebuiltMonitoring(
  sessionId: string,
  index: number,
  parsed: ParsedMonitoring,
): Promise<SaveOutcome> {
  return invokeTyped('insert_rebuilt_monitoring', { sessionId, index, parsed });
}

/**
 * Parses archived Garmin Connect JSON file `index` in Rust and stores its rows in the new
 * database. Rejects with kind `ARCHIVE_DAMAGED_KIND` when the copy no longer matches.
 */
export function insertRebuiltJson(sessionId: string, index: number): Promise<JsonImportResult> {
  return invokeTyped('insert_rebuilt_json', { sessionId, index });
}

/** Records archived file `index` as damaged or not an activity. */
export function skipRebuiltFile(
  sessionId: string,
  index: number,
  status: SkipStatus,
): Promise<null> {
  return invokeTyped('skip_rebuilt_file', { sessionId, index, status });
}

/**
 * Swaps the new database in. The rebuilt profile is the open profile afterwards. On a failed
 * swap the old database stays, open again if it was open; kind `PROFILE_CLOSED_KIND` means
 * it could not be opened again.
 */
export function commitRebuild(sessionId: string): Promise<RebuildCounts> {
  return invokeTyped('commit_rebuild', { sessionId });
}

/**
 * Deletes the new database and keeps the old one. The profile is open again if it was open
 * when the rebuild began.
 */
export function abortRebuild(sessionId: string): Promise<null> {
  return invokeTyped('abort_rebuild', { sessionId });
}

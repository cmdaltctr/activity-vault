/**
 * Typed wrappers for the import commands (tasks 5.1, 5.5). Rust: `src-tauri/src/commands/import.rs`.
 *
 * The UI drives the loop: `startImport`, then for each file in `plan.newFiles`
 * `readImportFile`, decode, and `saveImportFile` or `skipImportFile`, then `endImport`
 * (also on cancel). A file with `kind: 'json'` is not decoded: `importJsonFile` parses and
 * stores it in Rust (ADR-017). The steps are in `docs/import.md`. Every call rejects with an `IpcError`.
 */
import { Channel } from '@tauri-apps/api/core';

import type { FileStatus } from './bindings/FileStatus';
import type { ImportPlan } from './bindings/ImportPlan';
import type { ImportProgress } from './bindings/ImportProgress';
import type { ImportSource } from './bindings/ImportSource';
import type { JsonImportResult } from './bindings/JsonImportResult';
import type { ParsedActivity } from './bindings/ParsedActivity';
import type { ParsedMonitoring } from './bindings/ParsedMonitoring';
import type { SaveOutcome } from './bindings/SaveOutcome';
import { invokeTyped } from './invoke';

/** The statuses the UI may record for a file it could not import. */
export type SkipStatus = Extract<FileStatus, 'damaged' | 'not_activity'>;

/**
 * Chooses the source (a Rust dialog for a folder or zip; the mounted watch for a unit ID),
 * then scans and hashes it. `onProgress` gets hashing progress. Files it cannot read, and
 * damaged zip entries, are listed in `unreadableFiles` and the rest go on. Resolves to `null` when the
 * user cancels the dialog. Rejects with kind `update_pending` once an update is queued, and
 * for a watch with `watch_owned`, `not_found` or `volume_access_denied`.
 */
export function startImport(
  source: ImportSource,
  onProgress: (progress: ImportProgress) => void,
): Promise<ImportPlan | null> {
  return invokeTyped('start_import', { source, onProgress: new Channel(onProgress) });
}

/** The bytes of file `index`, for the decoder. */
export function readImportFile(sessionId: string, index: number): Promise<ArrayBuffer> {
  return invokeTyped('read_import_file', { sessionId, index });
}

/**
 * Archives file `index` and stores its activities, one per session (leg) in start-time order,
 * in one transaction. A single-session file sends a list of one.
 */
export function saveImportFile(
  sessionId: string,
  index: number,
  activities: ParsedActivity[],
): Promise<SaveOutcome> {
  return invokeTyped('save_import_file', { sessionId, index, activities });
}

/** Archives monitoring file `index` and merges its daily and intraday metrics. */
export function saveImportMonitoring(
  sessionId: string,
  index: number,
  parsed: ParsedMonitoring,
): Promise<SaveOutcome> {
  return invokeTyped('save_import_monitoring', { sessionId, index, parsed });
}

/**
 * Parses Garmin Connect JSON file `index` in Rust, archives it and stores its rows. Malformed
 * and unsupported files resolve to `damaged` and `not_activity` and are recorded as such.
 */
export function importJsonFile(sessionId: string, index: number): Promise<JsonImportResult> {
  return invokeTyped('import_json_file', { sessionId, index });
}

/** Records file `index` as damaged or not an activity. */
export function skipImportFile(
  sessionId: string,
  index: number,
  status: SkipStatus,
): Promise<null> {
  return invokeTyped('skip_import_file', { sessionId, index, status });
}

/** Ends the import (finished or cancelled) and deletes its temporary files. */
export function endImport(sessionId: string): Promise<null> {
  return invokeTyped('end_import', { sessionId });
}

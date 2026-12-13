// The import loop (task 5.5, design D2, ADR-010): start the session, then for each new file
// read, decode and save or skip it, then end the session. The UI drives the loop because
// the UI decodes FIT files. Garmin Connect JSON files (`kind: 'json'`) are parsed and stored
// in Rust instead (ADR-017). `end` runs in a `finally`: an abandoned session blocks
// "Update and restart" until the profile closes.
import type { ImportFile } from '../../../ipc/bindings/ImportFile';
import type { ImportPlan } from '../../../ipc/bindings/ImportPlan';
import type { JsonImportResult } from '../../../ipc/bindings/JsonImportResult';
import type { SaveOutcome } from '../../../ipc/bindings/SaveOutcome';
import { IpcError } from '../../../ipc/invoke';
import type { FileResult } from '../../../shared/lib/fit/process-file';
import { addFailure, addResult, type ImportCounts, startCounts } from './import-counts';

/** The calls the loop makes. The hook binds them to IPC; tests pass fakes. */
export interface RunSteps {
  /** Chooses the source and scans it. `null` when the user cancels the dialog. */
  start: () => Promise<ImportPlan | null>;
  /** Reads, decodes and saves or skips one file. Rejects only when an IPC call fails. */
  process: (sessionId: string, file: ImportFile) => Promise<FileResult<SaveOutcome>>;
  /** Parses and stores one Garmin Connect JSON file in Rust. Rejects only when IPC fails. */
  processJson: (sessionId: string, file: ImportFile) => Promise<JsonImportResult>;
  end: (sessionId: string) => Promise<unknown>;
  isCancelled: () => boolean;
  onPlan: (plan: ImportPlan) => void;
  /** `done` of `total` new files handled. */
  onFile: (done: number, total: number) => void;
}

type RunOutcome =
  | { kind: 'dialog_cancelled' }
  | {
      kind: 'finished';
      /** Every FIT and supported JSON file found. 0 means "No activity files were found". */
      total: number;
      cancelled: boolean;
      counts: ImportCounts;
    };

const FAILED_REASON = 'The file could not be imported.';

/** Only an `IpcError` carries a message written for the user. */
function reasonOf(error: unknown): string {
  return error instanceof IpcError ? error.message : FAILED_REASON;
}

/** A Garmin Connect JSON file holds health data, never an activity (ADR-017). */
function jsonFileResult(result: JsonImportResult): FileResult<SaveOutcome> {
  return result.kind === 'saved' ? { ...result, activities: 0 } : result;
}

/** Reads, decodes and saves one file: FIT in the UI, Garmin Connect JSON in Rust. */
async function fileResult(
  steps: RunSteps,
  sessionId: string,
  file: ImportFile,
): Promise<FileResult<SaveOutcome>> {
  if (file.kind === 'json') return jsonFileResult(await steps.processJson(sessionId, file));
  return steps.process(sessionId, file);
}

async function handleFile(
  steps: RunSteps,
  sessionId: string,
  file: ImportFile,
  counts: ImportCounts,
): Promise<ImportCounts> {
  try {
    return addResult(counts, file.name, await fileResult(steps, sessionId, file));
  } catch (error: unknown) {
    // A failed save leaves the file waiting (docs/import.md): count it and go on.
    return addFailure(counts, file.name, reasonOf(error));
  }
}

async function handleAll(steps: RunSteps, plan: ImportPlan): Promise<RunOutcome> {
  let counts = startCounts(plan);
  const files = plan.newFiles;
  for (const [position, file] of files.entries()) {
    if (steps.isCancelled()) {
      return { kind: 'finished', total: plan.total, cancelled: true, counts };
    }
    counts = await handleFile(steps, plan.sessionId, file, counts);
    steps.onFile(position + 1, files.length);
  }
  return { kind: 'finished', total: plan.total, cancelled: false, counts };
}

/** Runs one import from start to end. Rejects only when the start is refused. */
export async function runImport(steps: RunSteps): Promise<RunOutcome> {
  const plan = await steps.start();
  if (plan === null) return { kind: 'dialog_cancelled' };
  try {
    steps.onPlan(plan);
    return await handleAll(steps, plan);
  } finally {
    // The counts matter more than a failed clean-up; closing the profile also ends it.
    await steps.end(plan.sessionId).catch(() => undefined);
  }
}

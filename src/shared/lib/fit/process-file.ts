// One file of an import or a rebuild: read its bytes from Rust, decode them here, then save
// the activity legs or monitoring payload or record why it was skipped (design D2, D13,
// ADR-014; multisport legs: add-multisport-activities D5).
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import type { ParsedMonitoring } from '../../../ipc/bindings/ParsedMonitoring';
import { decode } from './decode';

/** The IPC calls for one file, already bound to its session and index. */
export interface FileSteps<O> {
  read: () => Promise<ArrayBuffer>;
  /** Saves every leg of the file in one call: one transaction in Rust (one entry for most files). */
  save: (activities: ParsedActivity[]) => Promise<O>;
  saveMonitoring?: (monitoring: ParsedMonitoring) => Promise<O>;
  skip: (status: 'damaged' | 'not_activity') => Promise<unknown>;
}

/**
 * What happened to the file: saved (with Rust's outcome and the number of activities sent,
 * one per leg, 0 for monitoring data) or skipped; damage has a reason.
 */
export type FileResult<O> =
  | { kind: 'saved'; outcome: O; activities: number }
  | { kind: 'not_activity' }
  | { kind: 'damaged'; reason: string };

/**
 * Reads, decodes and saves or skips one file. A damaged file is recorded and gives a
 * result. An IPC failure (read, save or skip) rejects, and so does a fault in the
 * normaliser: the file is then not recorded, so import counts it as failed and tries it
 * again next time, and a rebuild stops with the old database kept.
 */
export async function processFile<O>(
  steps: FileSteps<O>,
  homeTimeZone: string,
): Promise<FileResult<O>> {
  const result = decode(new Uint8Array(await steps.read()), homeTimeZone);
  if (result.kind === 'activity') {
    const outcome = await steps.save(result.activities);
    return { kind: 'saved', outcome, activities: result.activities.length };
  }
  if (result.kind === 'monitoring' && steps.saveMonitoring !== undefined) {
    return { kind: 'saved', outcome: await steps.saveMonitoring(result.monitoring), activities: 0 };
  }
  const skipStatus = result.kind === 'damaged' ? 'damaged' : 'not_activity';
  await steps.skip(skipStatus);
  return result.kind === 'damaged'
    ? { kind: 'damaged', reason: result.reason }
    : { kind: 'not_activity' };
}

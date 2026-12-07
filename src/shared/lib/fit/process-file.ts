// One file of an import or a rebuild: read its bytes from Rust, decode them here, then save
// the activity or monitoring payload or record why it was skipped (design D2, D13, ADR-014).
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import type { ParsedMonitoring } from '../../../ipc/bindings/ParsedMonitoring';
import { decode } from './decode';

/** The IPC calls for one file, already bound to its session and index. */
export interface FileSteps<O> {
  read: () => Promise<ArrayBuffer>;
  save: (activity: ParsedActivity) => Promise<O>;
  saveMonitoring?: (monitoring: ParsedMonitoring) => Promise<O>;
  skip: (status: 'damaged' | 'not_activity') => Promise<unknown>;
}

/** What happened to the file: saved (with Rust's outcome) or skipped; damage has a reason. */
export type FileResult<O> =
  { kind: 'saved'; outcome: O } | { kind: 'not_activity' } | { kind: 'damaged'; reason: string };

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
    return { kind: 'saved', outcome: await steps.save(result.activity) };
  }
  if (result.kind === 'monitoring' && steps.saveMonitoring !== undefined) {
    return { kind: 'saved', outcome: await steps.saveMonitoring(result.monitoring) };
  }
  const skipStatus = result.kind === 'damaged' ? 'damaged' : 'not_activity';
  await steps.skip(skipStatus);
  return result.kind === 'damaged'
    ? { kind: 'damaged', reason: result.reason }
    : { kind: 'not_activity' };
}

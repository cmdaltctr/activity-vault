// One file of an import or a rebuild: read its bytes from Rust, decode them here, then save
// the activity or record why it was skipped (design D2 and D13). Import and rebuild share
// this step, so both treat a file the same way.
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import { decode } from './decode';

/** The IPC calls for one file, already bound to its session and index. */
export interface FileSteps<O> {
  read: () => Promise<ArrayBuffer>;
  save: (activity: ParsedActivity) => Promise<O>;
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
  await steps.skip(result.kind);
  return result.kind === 'damaged' ? { kind: 'damaged', reason: result.reason } : result;
}

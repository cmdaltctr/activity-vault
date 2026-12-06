import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';

import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import * as decoder from './decode';
import { type FileSteps, processFile } from './process-file';

// Lets one test make the SDK decoder throw, which no synthetic file triggers reliably.
vi.mock('./decode', async (importOriginal) => {
  const real = await importOriginal<typeof decoder>();
  return { decode: vi.fn(real.decode) };
});

// Synthetic fixtures made by scripts/make-fixtures.mjs.
const bytes = (name: string): ArrayBuffer => {
  // A copy, so the result is a plain ArrayBuffer like the one IPC returns.
  return Uint8Array.from(readFileSync(`fixtures/fit/${name}`)).buffer;
};

function steps(read: () => Promise<ArrayBuffer>) {
  const save = vi.fn<(activity: ParsedActivity) => Promise<'imported'>>(() =>
    Promise.resolve('imported'),
  );
  const skip = vi.fn<(status: 'damaged' | 'not_activity') => Promise<null>>(() =>
    Promise.resolve(null),
  );
  const all: FileSteps<'imported'> = { read, save, skip };
  return { all, save, skip };
}

describe('processFile (design D2 and D13: decode in the UI, then save or skip)', () => {
  test('an activity file is saved with its parsed data', async () => {
    const { all, save, skip } = steps(() => Promise.resolve(bytes('walk-gps-hr.fit')));
    await expect(processFile(all, 'UTC')).resolves.toEqual({ kind: 'saved', outcome: 'imported' });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0].sport).toBe('walking');
    expect(skip).not.toHaveBeenCalled();
  });

  test('a FIT file that is not an activity is recorded as not_activity', async () => {
    const { all, save, skip } = steps(() => Promise.resolve(bytes('settings.fit')));
    await expect(processFile(all, 'UTC')).resolves.toEqual({ kind: 'not_activity' });
    expect(skip).toHaveBeenCalledWith('not_activity');
    expect(save).not.toHaveBeenCalled();
  });

  test('a damaged file is recorded as damaged', async () => {
    const { all, save, skip } = steps(() => Promise.resolve(bytes('damaged.fit')));
    await expect(processFile(all, 'UTC')).resolves.toEqual({
      kind: 'damaged',
      reason: expect.stringMatching(/\S/) as string,
    });
    expect(skip).toHaveBeenCalledWith('damaged');
    expect(save).not.toHaveBeenCalled();
  });

  test('bytes that are not FIT are recorded as damaged', async () => {
    const { all, skip } = steps(() => Promise.resolve(new ArrayBuffer(3)));
    await expect(processFile(all, 'UTC')).resolves.toEqual({
      kind: 'damaged',
      reason: 'The file is not a FIT file.',
    });
    expect(skip).toHaveBeenCalledWith('damaged');
  });

  test('a decoder that throws counts as damaged, not as a failed run', async () => {
    vi.mocked(decoder.decode).mockImplementationOnce(() => {
      throw new TypeError('unexpected message shape');
    });
    const { all, skip } = steps(() => Promise.resolve(bytes('walk-gps-hr.fit')));
    await expect(processFile(all, 'UTC')).resolves.toEqual({
      kind: 'damaged',
      reason: 'The file could not be read.',
    });
    expect(skip).toHaveBeenCalledWith('damaged');
  });

  test('an IPC failure while reading reaches the caller', async () => {
    const { all, save, skip } = steps(() => Promise.reject(new Error('read failed')));
    await expect(processFile(all, 'UTC')).rejects.toThrow('read failed');
    expect(save).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
  });
});

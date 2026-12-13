import { Encoder } from '@garmin/fitsdk';
import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';

import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import type { ParsedMonitoring } from '../../../ipc/bindings/ParsedMonitoring';
import { type FileSteps, processFile } from './process-file';

// Synthetic fixtures made by scripts/make-fixtures.mjs.
const bytes = (name: string): ArrayBuffer => {
  // A copy, so the result is a plain ArrayBuffer like the one IPC returns.
  return Uint8Array.from(readFileSync(`fixtures/fit/${name}`)).buffer;
};

function steps(read: () => Promise<ArrayBuffer>) {
  const save = vi.fn<(activities: ParsedActivity[]) => Promise<'imported'>>(() =>
    Promise.resolve('imported'),
  );
  const skip = vi.fn<(status: 'damaged' | 'not_activity') => Promise<null>>(() =>
    Promise.resolve(null),
  );
  const all: FileSteps<'imported'> = { read, save, skip };
  return { all, save, skip };
}

/** A synthetic daily-tracking file: FIT message numbers 0 (file_id), 103 and 55. */
function monitoringBytes(): ArrayBuffer {
  const start = new Date('2019-03-10T00:00:00Z');
  // The SDK types declare enums as numbers; the encoder also takes their names.
  const fileId: Record<string, unknown> = { type: 'monitoringB', serialNumber: 1 };
  const info: Record<string, unknown> = { timestamp: start, localTimestamp: 920592000 };
  const sample: Record<string, unknown> = { timestamp: start, activityType: 'walking', steps: 9 };
  const encoder = new Encoder();
  encoder.onMesg(0, fileId);
  encoder.onMesg(103, info);
  encoder.onMesg(55, sample);
  return Uint8Array.from(encoder.close()).buffer;
}

describe('processFile (design D2 and D13: decode in the UI, then save or skip)', () => {
  test('an activity file is saved with its parsed data, as a list of one', async () => {
    const { all, save, skip } = steps(() => Promise.resolve(bytes('walk-gps-hr.fit')));
    await expect(processFile(all, 'UTC')).resolves.toEqual({
      kind: 'saved',
      outcome: 'imported',
      activities: 1,
    });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0].map((a) => a.sport)).toEqual(['walking']);
    expect(skip).not.toHaveBeenCalled();
  });

  test('a multisport file is saved once with every leg in order', async () => {
    const { all, save, skip } = steps(() => Promise.resolve(bytes('triathlon.fit')));
    await expect(processFile(all, 'UTC')).resolves.toEqual({
      kind: 'saved',
      outcome: 'imported',
      activities: 5,
    });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0].map((a) => [a.sessionIndex, a.sport])).toEqual([
      [0, 'open_water'],
      [1, 'transition'],
      [2, 'cycling'],
      [3, 'transition'],
      [4, 'running'],
    ]);
    expect(skip).not.toHaveBeenCalled();
  });

  test('a monitoring file is saved as monitoring data, with no activities', async () => {
    const monitoring = monitoringBytes();
    const saveMonitoring = vi.fn<(m: ParsedMonitoring) => Promise<'imported'>>(() =>
      Promise.resolve('imported'),
    );
    const { all, save } = steps(() => Promise.resolve(monitoring));
    await expect(processFile({ ...all, saveMonitoring }, 'UTC')).resolves.toEqual({
      kind: 'saved',
      outcome: 'imported',
      activities: 0,
    });
    expect(saveMonitoring).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  test('a monitoring file is not_activity where monitoring data is not saved', async () => {
    const { all, save, skip } = steps(() => Promise.resolve(monitoringBytes()));
    await expect(processFile(all, 'UTC')).resolves.toEqual({ kind: 'not_activity' });
    expect(skip).toHaveBeenCalledWith('not_activity');
    expect(save).not.toHaveBeenCalled();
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

  test('a normaliser crash rejects and records nothing, so the file is tried again', async () => {
    // The file has no local time, so the offset comes from the home zone. A zone name that
    // Intl does not know (a hand-edited profiles.json) throws a RangeError: a fault in the
    // app's input, not in the file.
    const { all, save, skip } = steps(() => Promise.resolve(bytes('no-serial-no-local-time.fit')));
    await expect(processFile(all, 'Not/A_Zone')).rejects.toThrow(RangeError);
    expect(skip).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  test('an IPC failure while reading reaches the caller', async () => {
    const { all, save, skip } = steps(() => Promise.reject(new Error('read failed')));
    await expect(processFile(all, 'UTC')).rejects.toThrow('read failed');
    expect(save).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
  });
});

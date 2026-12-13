import { describe, expect, test, vi } from 'vitest';

import type { ImportFile } from '../../../ipc/bindings/ImportFile';
import type { ImportPlan } from '../../../ipc/bindings/ImportPlan';
import type { JsonImportResult } from '../../../ipc/bindings/JsonImportResult';
import type { SaveOutcome } from '../../../ipc/bindings/SaveOutcome';
import { IpcError } from '../../../ipc/invoke';
import type { FileResult } from '../../../shared/lib/fit/process-file';
import { runImport, type RunSteps } from './run-import';

const file = (index: number): ImportFile => ({
  index,
  name: `f${String(index)}.fit`,
  size: 10,
  kind: 'fit',
});
const jsonFile = (index: number, name: string): ImportFile => ({
  index,
  name,
  size: 10,
  kind: 'json',
});

const PLAN: ImportPlan = {
  sessionId: 's1',
  total: 4,
  newFiles: [file(0), file(1), file(2)],
  duplicateFiles: 1,
  unreadableFiles: [],
  skippedEntries: 0,
};

const IMPORTED: FileResult<SaveOutcome> = { kind: 'saved', outcome: 'imported', activities: 1 };
const JSON_IMPORTED: JsonImportResult = { kind: 'saved', outcome: 'imported' };

function makeSteps(overrides: Partial<RunSteps> = {}) {
  const steps = {
    start: vi.fn<RunSteps['start']>(() => Promise.resolve(PLAN)),
    process: vi.fn<RunSteps['process']>(() => Promise.resolve(IMPORTED)),
    processJson: vi.fn<RunSteps['processJson']>(() => Promise.resolve(JSON_IMPORTED)),
    end: vi.fn<RunSteps['end']>(() => Promise.resolve(null)),
    isCancelled: vi.fn<RunSteps['isCancelled']>(() => false),
    onPlan: vi.fn<RunSteps['onPlan']>(),
    onFile: vi.fn<RunSteps['onFile']>(),
    ...overrides,
  };
  return steps;
}

describe('runImport with Garmin Connect JSON files (ADR-017)', () => {
  test('JSON files go to Rust and FIT files to the decoder, each counted', async () => {
    const plan: ImportPlan = {
      ...PLAN,
      total: 4,
      duplicateFiles: 0,
      newFiles: [
        file(0),
        jsonFile(1, 'sleepData.json'),
        jsonFile(2, 'gear.json'),
        jsonFile(3, 'x.json'),
      ],
    };
    const steps = makeSteps({
      start: () => Promise.resolve(plan),
      processJson: vi.fn<RunSteps['processJson']>((_, f) =>
        Promise.resolve<JsonImportResult>(
          f.index === 1
            ? JSON_IMPORTED
            : f.index === 2
              ? { kind: 'not_activity' }
              : { kind: 'damaged', reason: 'The file is not valid JSON.' },
        ),
      ),
    });
    const outcome = await runImport(steps);
    expect(vi.mocked(steps.process).mock.calls.map(([, f]) => f.index)).toEqual([0]);
    expect(vi.mocked(steps.processJson).mock.calls.map(([id, f]) => [id, f.index])).toEqual([
      ['s1', 1],
      ['s1', 2],
      ['s1', 3],
    ]);
    // The JSON file holds no activity and is not an activity file: only the FIT file adds one.
    expect(outcome).toMatchObject({
      counts: {
        imported: 2,
        activityFiles: 1,
        activities: 1,
        notActivity: 1,
        failed: [{ name: 'x.json', reason: 'The file is not valid JSON.' }],
      },
    });
  });

  test('a refused JSON save is counted as failed and the run goes on', async () => {
    const plan: ImportPlan = { ...PLAN, newFiles: [jsonFile(0, 'gear.json'), file(1)] };
    const steps = makeSteps({
      start: () => Promise.resolve(plan),
      processJson: () =>
        Promise.reject(new IpcError({ kind: 'sqlite', message: 'The database refused a row.' })),
    });
    const outcome = await runImport(steps);
    expect(outcome).toMatchObject({
      counts: {
        imported: 1,
        failed: [{ name: 'gear.json', reason: 'The database refused a row.' }],
      },
    });
  });
});

describe('runImport (task 5.5)', () => {
  test('handles every new file in order, then ends the session once', async () => {
    const steps = makeSteps();
    const outcome = await runImport(steps);
    expect(vi.mocked(steps.process).mock.calls.map(([id, f]) => [id, f.index])).toEqual([
      ['s1', 0],
      ['s1', 1],
      ['s1', 2],
    ]);
    expect(steps.end).toHaveBeenCalledExactlyOnceWith('s1');
    expect(outcome).toEqual({
      kind: 'finished',
      total: 4,
      cancelled: false,
      counts: {
        imported: 3,
        activityFiles: 3,
        activities: 3,
        duplicates: 1,
        notActivity: 0,
        failed: [],
        skippedEntries: 0,
      },
    });
  });

  test('a multisport file counts as one file and all of its activities', async () => {
    const triathlon: FileResult<SaveOutcome> = {
      kind: 'saved',
      outcome: 'imported',
      activities: 5,
    };
    const steps = makeSteps({
      process: vi.fn<RunSteps['process']>((_, f) =>
        Promise.resolve(f.index === 0 ? triathlon : IMPORTED),
      ),
    });
    const outcome = await runImport(steps);
    expect(outcome).toMatchObject({ counts: { imported: 3, activityFiles: 3, activities: 7 } });
  });

  test('files the start could not read are in the failed count of the summary', async () => {
    const plan = { ...PLAN, total: 5, unreadableFiles: ['bad.fit'] };
    const steps = makeSteps({ start: () => Promise.resolve(plan) });
    const outcome = await runImport(steps);
    expect(outcome).toMatchObject({
      kind: 'finished',
      total: 5,
      counts: {
        imported: 3,
        failed: [{ name: 'bad.fit', reason: 'The file could not be read.' }],
      },
    });
  });

  test('reports the plan, then progress after each file', async () => {
    const steps = makeSteps();
    await runImport(steps);
    expect(steps.onPlan).toHaveBeenCalledExactlyOnceWith(PLAN);
    expect(vi.mocked(steps.onFile).mock.calls).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  test('a damaged file is listed and the run goes on (spec "One damaged file")', async () => {
    const steps = makeSteps({
      process: vi.fn<RunSteps['process']>((_, f) =>
        Promise.resolve(f.index === 1 ? { kind: 'damaged', reason: 'Corrupt.' } : IMPORTED),
      ),
    });
    const outcome = await runImport(steps);
    expect(steps.process).toHaveBeenCalledTimes(3);
    expect(outcome).toMatchObject({
      counts: { imported: 2, failed: [{ name: 'f1.fit', reason: 'Corrupt.' }] },
    });
  });

  test('a failed IPC step counts the file as failed, goes on, and still ends', async () => {
    const steps = makeSteps({
      process: vi.fn<RunSteps['process']>((_, f) =>
        f.index === 0
          ? Promise.reject(new IpcError({ kind: 'io', message: 'The disk is full.' }))
          : Promise.resolve(IMPORTED),
      ),
    });
    const outcome = await runImport(steps);
    expect(outcome).toMatchObject({
      counts: { imported: 2, failed: [{ name: 'f0.fit', reason: 'The disk is full.' }] },
    });
    expect(steps.end).toHaveBeenCalledExactlyOnceWith('s1');
  });

  test('a rejection that is not an IpcError gets a plain reason', async () => {
    const reasons = async (reject: () => Promise<never>) => {
      const outcome = await runImport(makeSteps({ process: reject }));
      return outcome.kind === 'finished' ? outcome.counts.failed.map((f) => f.reason) : [];
    };
    const plain = Array<string>(3).fill('The file could not be imported.');
    expect(await reasons(() => Promise.reject(new Error('internal detail')))).toEqual(plain);
  });

  test('cancel stops before the next file, keeps the counts and ends the session', async () => {
    let calls = 0;
    const steps = makeSteps({
      process: vi.fn<RunSteps['process']>(() => {
        calls += 1;
        return Promise.resolve(IMPORTED);
      }),
      isCancelled: () => calls >= 2,
    });
    const outcome = await runImport(steps);
    expect(steps.process).toHaveBeenCalledTimes(2);
    expect(steps.end).toHaveBeenCalledExactlyOnceWith('s1');
    expect(outcome).toMatchObject({ kind: 'finished', cancelled: true, counts: { imported: 2 } });
  });

  test('cancelled while scanning: no file is handled, the session still ends', async () => {
    const steps = makeSteps({ isCancelled: () => true });
    const outcome = await runImport(steps);
    expect(steps.process).not.toHaveBeenCalled();
    expect(steps.end).toHaveBeenCalledExactlyOnceWith('s1');
    expect(outcome).toMatchObject({ cancelled: true, counts: { imported: 0 } });
  });

  test('a cancelled dialog starts nothing and ends nothing', async () => {
    const steps = makeSteps({ start: () => Promise.resolve(null) });
    await expect(runImport(steps)).resolves.toEqual({ kind: 'dialog_cancelled' });
    expect(steps.end).not.toHaveBeenCalled();
    expect(steps.onPlan).not.toHaveBeenCalled();
  });

  test('a refused start rejects with its error (for example update_pending)', async () => {
    const error = new IpcError({ kind: 'update_pending', message: 'An update is being installed' });
    const steps = makeSteps({ start: () => Promise.reject(error) });
    await expect(runImport(steps)).rejects.toBe(error);
    expect(steps.end).not.toHaveBeenCalled();
  });

  test('a failed end does not hide the counts', async () => {
    const steps = makeSteps({
      end: () => Promise.reject(new IpcError({ kind: 'io', message: 'x' })),
    });
    await expect(runImport(steps)).resolves.toMatchObject({ counts: { imported: 3 } });
  });

  test('the session ends even when a progress callback throws', async () => {
    const steps = makeSteps({
      onFile: () => {
        throw new Error('render failed');
      },
    });
    await expect(runImport(steps)).rejects.toThrow('render failed');
    expect(steps.end).toHaveBeenCalledExactlyOnceWith('s1');
  });

  test('no files found: finished with total 0 and the session ends', async () => {
    const empty = { ...PLAN, total: 0, newFiles: [], duplicateFiles: 0 };
    const steps = makeSteps({ start: () => Promise.resolve(empty) });
    await expect(runImport(steps)).resolves.toMatchObject({ kind: 'finished', total: 0 });
    expect(steps.end).toHaveBeenCalledExactlyOnceWith('s1');
  });
});

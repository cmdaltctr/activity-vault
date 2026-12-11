import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';

import type { ImportPlan } from '../../../ipc/bindings/ImportPlan';
import type { ImportProgress } from '../../../ipc/bindings/ImportProgress';
import type { ImportSource } from '../../../ipc/bindings/ImportSource';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { type ImportRunner, useImportRunner } from './use-import-runner';

const ME = '11111111-1111-4111-8111-111111111111';

// Synthetic fixture made by scripts/make-fixtures.mjs; a copy, like the buffer IPC returns.
const WALK = Uint8Array.from(readFileSync('fixtures/fit/walk-gps-hr.fit')).buffer;
const DAMAGED = Uint8Array.from(readFileSync('fixtures/fit/damaged.fit')).buffer;

const PLAN: ImportPlan = {
  sessionId: 's1',
  total: 3,
  newFiles: [
    { index: 0, name: 'a.fit', size: 1, kind: 'fit' },
    { index: 1, name: 'b.fit', size: 1, kind: 'fit' },
  ],
  duplicateFiles: 1,
  unreadableFiles: [],
  skippedEntries: 0,
};

interface Mock {
  plan?: ImportPlan | null;
  startError?: { kind: string; message: string };
  /** Bytes per index; a missing index never answers (the read hangs). */
  files?: Record<number, ArrayBuffer | Promise<ArrayBuffer>>;
  onStart?: (progress: { onmessage: (p: ImportProgress) => void }) => void;
}

type Handler = (args: Record<string, unknown>) => unknown;

function mockImport({ plan = PLAN, startError, files = { 0: WALK, 1: DAMAGED }, onStart }: Mock) {
  const sent: [string, unknown][] = [];
  const handlers: Record<string, Handler> = {
    start_import: (args) => {
      onStart?.((args as { onProgress: { onmessage: (p: ImportProgress) => void } }).onProgress);
      return startError ? throwValue(startError) : plan;
    },
    read_import_file: (args) => {
      const { index } = args as { index?: number };
      const bytes = index === undefined ? undefined : files[index];
      return bytes ?? new Promise(() => undefined);
    },
    save_import_file: () => 'imported',
    skip_import_file: () => null,
    end_import: () => null,
  };
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    const handler = handlers[cmd];
    if (handler === undefined)
      return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    return handler((args ?? {}) as Record<string, unknown>);
  });
  return sent;
}

async function renderRunner() {
  const latest: { runner?: ImportRunner } = {};
  function Probe() {
    latest.runner = useImportRunner(ME, 'Europe/London');
    return null;
  }
  const rendered = await render(<Probe />);
  const runner = () => {
    if (!latest.runner) throw new Error('hook did not render');
    return latest.runner;
  };
  /** Starts a run without waiting for it; returns the run's promise. */
  const begin = (source: ImportSource) => {
    let run: Promise<void> = Promise.resolve();
    act(() => {
      run = runner().start(source);
    });
    return run;
  };
  return { runner, begin, ...rendered };
}

const commands = (sent: [string, unknown][]) => sent.map(([cmd]) => cmd);

test('a run saves or skips each file, ends the session and shows the counts', async () => {
  const sent = mockImport({});
  const { runner, client } = await renderRunner();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(() => runner().start({ kind: 'folder' }));
  expect(commands(sent)).toEqual([
    'start_import',
    'read_import_file',
    'save_import_file',
    'read_import_file',
    'skip_import_file',
    'end_import',
  ]);
  expect(sent[0]?.[1]).toMatchObject({ source: { kind: 'folder' } });
  expect(sent.at(-1)?.[1]).toEqual({ sessionId: 's1' });
  expect(runner().phase).toMatchObject({
    name: 'finished',
    cancelled: false,
    counts: { imported: 1, duplicates: 1, failed: [{ name: 'b.fit' }] },
  });
  expect(runner().isBusy).toBe(false);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['profile', ME] });
});

test('unmount mid-run ends the session at once (an abandoned session blocks updates)', async () => {
  const sent = mockImport({ files: {} });
  const { runner, begin, unmount } = await renderRunner();
  void begin({ kind: 'zip' });
  await settle();
  expect(runner().phase).toEqual({ name: 'importing', done: 0, total: 2 });
  expect(commands(sent)).not.toContain('end_import');
  unmount();
  await settle();
  expect(sent.filter(([cmd]) => cmd === 'end_import')).toEqual([
    ['end_import', { sessionId: 's1' }],
  ]);
});

test('update_pending at start shows its plain message and runs nothing', async () => {
  const message = 'An update is being installed. Import again after the restart.';
  const sent = mockImport({ startError: { kind: 'update_pending', message } });
  const { runner } = await renderRunner();
  await act(() => runner().start({ kind: 'folder' }));
  expect(runner().phase).toEqual({ name: 'failed', message });
  expect(commands(sent)).toEqual(['start_import']);
  act(() => {
    runner().dismiss();
  });
  expect(runner().phase).toEqual({ name: 'idle' });
});

test('a cancelled dialog goes back to idle without a summary', async () => {
  const sent = mockImport({ plan: null });
  const { runner } = await renderRunner();
  await act(() => runner().start({ kind: 'zip' }));
  expect(runner().phase).toEqual({ name: 'idle' });
  expect(commands(sent)).toEqual(['start_import']);
});

test('cancel stops before the next file and still ends the session', async () => {
  let release: (bytes: ArrayBuffer) => void = () => undefined;
  const gate = new Promise<ArrayBuffer>((resolve) => (release = resolve));
  const three: ImportPlan = {
    ...PLAN,
    newFiles: [...PLAN.newFiles, { index: 2, name: 'c.fit', size: 1, kind: 'fit' }],
  };
  const sent = mockImport({ plan: three, files: { 0: WALK, 1: gate, 2: WALK } });
  const { runner, begin } = await renderRunner();
  const run = begin({ kind: 'folder' });
  await settle();
  act(() => {
    runner().cancel();
  });
  await act(async () => {
    release(WALK);
    await run;
  });
  const reads = sent.filter(([cmd]) => cmd === 'read_import_file').map(([, args]) => args);
  expect(reads).toEqual([
    { sessionId: 's1', index: 0 },
    { sessionId: 's1', index: 1 },
  ]);
  expect(commands(sent).at(-1)).toBe('end_import');
  expect(runner().phase).toMatchObject({ name: 'finished', cancelled: true });
});

test('cancel during the scan ends the session as soon as it starts', async () => {
  let release: (plan: ImportPlan) => void = () => undefined;
  const sent: string[] = [];
  mockIPC((cmd) => {
    sent.push(cmd);
    if (cmd === 'start_import') return new Promise<ImportPlan>((resolve) => (release = resolve));
    return null;
  });
  const { runner, begin } = await renderRunner();
  const run = begin({ kind: 'folder' });
  act(() => {
    runner().cancel();
  });
  await act(async () => {
    release(PLAN);
    await run;
  });
  expect(sent).toEqual(['start_import', 'end_import']);
  expect(runner().phase).toMatchObject({ name: 'finished', cancelled: true });
});

test('scan progress shows files done of total, and a late message does not undo the import', async () => {
  let progress: { onmessage: (p: ImportProgress) => void } | undefined;
  mockImport({ files: {}, onStart: (p) => (progress = p) });
  const { runner, begin } = await renderRunner();
  void begin({ kind: 'folder' });
  act(() => {
    progress?.onmessage({ done: 1, total: 3 });
  });
  expect(runner().phase).toEqual({ name: 'scanning', done: 1, total: 3 });
  await settle();
  act(() => {
    progress?.onmessage({ done: 3, total: 3 });
  });
  expect(runner().phase).toEqual({ name: 'importing', done: 0, total: 2 });
});

test('a late scan message after a run with no new files keeps the summary', async () => {
  let progress: { onmessage: (p: ImportProgress) => void } | undefined;
  mockImport({ plan: { ...PLAN, newFiles: [] }, onStart: (p) => (progress = p) });
  const { runner } = await renderRunner();
  await act(() => runner().start({ kind: 'folder' }));
  expect(runner().phase).toMatchObject({ name: 'finished' });
  act(() => {
    progress?.onmessage({ done: 2, total: 2 });
  });
  expect(runner().phase).toMatchObject({ name: 'finished' });
  expect(runner().isBusy).toBe(false);
});

test('a late scan message after a failed start keeps the error', async () => {
  let progress: { onmessage: (p: ImportProgress) => void } | undefined;
  const startError = { kind: 'io', message: 'The folder could not be read.' };
  mockImport({ startError, onStart: (p) => (progress = p) });
  const { runner } = await renderRunner();
  await act(() => runner().start({ kind: 'folder' }));
  act(() => {
    progress?.onmessage({ done: 1, total: 2 });
  });
  expect(runner().phase).toEqual({ name: 'failed', message: startError.message });
});

test('a second start while one runs is ignored (one import at a time)', async () => {
  const sent = mockImport({ files: {} });
  const { runner, begin } = await renderRunner();
  void begin({ kind: 'folder' });
  await settle();
  await act(() => runner().start({ kind: 'zip' }));
  expect(commands(sent).filter((cmd) => cmd === 'start_import')).toHaveLength(1);
});

test('the chooser opens and closes', async () => {
  mockImport({});
  const { runner } = await renderRunner();
  expect(runner().isChooserOpen).toBe(false);
  act(() => {
    runner().openChooser();
  });
  expect(runner().isChooserOpen).toBe(true);
  act(() => {
    runner().closeChooser();
  });
  expect(runner().isChooserOpen).toBe(false);
});

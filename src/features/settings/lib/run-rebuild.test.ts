import { readFileSync } from 'node:fs';

import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, test, vi } from 'vitest';

import type { RebuildCounts } from '../../../ipc/bindings/RebuildCounts';
import { throwValue } from '../../../ipc/test-helpers';
import * as fileStep from '../../../shared/lib/fit/process-file';
import { rebuildRows, type RebuildProgress, runRebuild } from './run-rebuild';

// Lets one test make the file step throw a plain error (a bug), which no IPC reply can do:
// the wrappers turn every rejection into an `IpcError`.
vi.mock('../../../shared/lib/fit/process-file', async (importOriginal) => {
  const real = await importOriginal<typeof fileStep>();
  return { processFile: vi.fn(real.processFile) };
});

const PROFILE = { id: '11111111-1111-4111-8111-111111111111', timeZone: 'Europe/London' };
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COUNTS: RebuildCounts = {
  filesRead: 3,
  activityFilesStored: 1,
  activitiesStored: 1,
  monitoringStored: 0,
  jsonStored: 0,
  duplicatesSkipped: 0,
  damaged: 1,
  notActivity: 1,
};

// Synthetic fixtures made by scripts/make-fixtures.mjs.
const bytes = (name: string): ArrayBuffer =>
  Uint8Array.from(readFileSync(`fixtures/fit/${name}`)).buffer;
const FILES = [bytes('walk-gps-hr.fit'), bytes('settings.fit'), new ArrayBuffer(3)];

type Failure = { kind: string; message: string };

interface Mock {
  /** The archived files; the default has one activity, one settings file and junk. */
  files?: ArrayBuffer[];
  /** Fails the first call to this command. */
  fail?: Partial<Record<string, Failure>>;
  /** Runs before each file read, for example to cancel part way. */
  beforeRead?: (index: number) => void;
  /** The kind of each file; all `fit` by default. */
  kinds?: ('fit' | 'json')[];
  /** Replies to `insert_rebuilt_json`, by index; `imported` by default. */
  json?: Partial<Record<number, unknown>>;
}

const DISK_FULL: Failure = { kind: 'io', message: 'The disk is full.' };

/** Mocks the rebuild commands; returns the commands in the order they were sent. */
function mockRebuild({ files = FILES, fail = {}, beforeRead, kinds, json = {} }: Mock = {}) {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    const failure = fail[cmd];
    if (failure) return throwValue(failure);
    switch (cmd) {
      case 'begin_rebuild':
        return {
          sessionId: SESSION,
          total: files.length,
          fileKinds: kinds ?? files.map(() => 'fit'),
        };
      case 'read_rebuild_file': {
        const { index } = args as { index: number };
        beforeRead?.(index);
        return files[index];
      }
      case 'insert_rebuilt_file':
        return 'imported';
      case 'insert_rebuilt_json': {
        const reply = json[(args as { index: number }).index];
        return reply ?? { kind: 'saved', outcome: 'imported' };
      }
      case 'commit_rebuild':
        return COUNTS;
      default:
        return null;
    }
  });
  const commands = () => sent.map(([cmd]) => cmd);
  return { sent, commands };
}

function run(signal = new AbortController().signal) {
  const progress: RebuildProgress[] = [];
  const result = runRebuild(PROFILE, signal, (p) => progress.push(p));
  return { result, progress };
}

describe('runRebuild (design D13, spec activity-import "Rebuild" and "Rebuild fails")', () => {
  test('decodes every archived file, inserts or skips it, then commits', async () => {
    const { sent, commands } = mockRebuild();
    const { result, progress } = run();
    await expect(result).resolves.toEqual({ kind: 'done', counts: COUNTS });
    expect(commands()).toEqual([
      'begin_rebuild',
      'read_rebuild_file',
      'insert_rebuilt_file',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'commit_rebuild',
    ]);
    expect(sent[0]).toEqual(['begin_rebuild', { id: PROFILE.id }]);
    expect(sent[1]).toEqual(['read_rebuild_file', { sessionId: SESSION, index: 0 }]);
    expect(sent[2]?.[1]).toMatchObject({
      sessionId: SESSION,
      index: 0,
      activities: [{ sport: 'walking', sessionIndex: 0 }],
    });
    expect(sent[4]).toEqual([
      'skip_rebuilt_file',
      { sessionId: SESSION, index: 1, status: 'not_activity' },
    ]);
    expect(sent[6]).toEqual([
      'skip_rebuilt_file',
      { sessionId: SESSION, index: 2, status: 'damaged' },
    ]);
    expect(sent[7]).toEqual(['commit_rebuild', { sessionId: SESSION }]);
    expect(progress).toEqual([
      { done: 0, total: 3 },
      { done: 1, total: 3 },
      { done: 2, total: 3 },
      { done: 3, total: 3 },
    ]);
  });

  test("decodes with the profile's home time zone", async () => {
    // This file has no local time, so the home zone gives its UTC offset.
    const { sent } = mockRebuild({ files: [bytes('no-serial-no-local-time.fit')] });
    await runRebuild(
      { ...PROFILE, timeZone: 'Asia/Tokyo' },
      new AbortController().signal,
      () => undefined,
    );
    expect(sent[2]?.[1]).toMatchObject({ activities: [{ utcOffsetS: 9 * 3600 }] });
  });

  test('a multisport file is inserted once with every leg in order', async () => {
    const { sent, commands } = mockRebuild({ files: [bytes('triathlon.fit')] });
    await run().result;
    expect(commands()).toEqual([
      'begin_rebuild',
      'read_rebuild_file',
      'insert_rebuilt_file',
      'commit_rebuild',
    ]);
    const { activities } = sent[2]?.[1] as { activities: { sessionIndex: number }[] };
    expect(activities.map((a) => a.sessionIndex)).toEqual([0, 1, 2, 3, 4]);
  });

  test('an archive with no files commits at once', async () => {
    const { commands } = mockRebuild({ files: [] });
    const { result, progress } = run();
    await expect(result).resolves.toEqual({ kind: 'done', counts: COUNTS });
    expect(progress).toEqual([{ done: 0, total: 0 }]);
    expect(commands()).toEqual(['begin_rebuild', 'commit_rebuild']);
  });

  test.each(['read_rebuild_file', 'insert_rebuilt_file', 'skip_rebuilt_file'])(
    'a failed %s aborts and never commits; the old database stays',
    async (cmd) => {
      const { sent, commands } = mockRebuild({ fail: { [cmd]: DISK_FULL } });
      const { result } = run();
      await expect(result).resolves.toEqual({
        kind: 'failed',
        message: DISK_FULL.message,
        profileClosed: false,
      });
      expect(commands()).not.toContain('commit_rebuild');
      expect(sent.at(-1)).toEqual(['abort_rebuild', { sessionId: SESSION }]);
      expect(commands().filter((c) => c === 'abort_rebuild')).toHaveLength(1);
    },
  );

  test('a refused start sends nothing else (no session to abort)', async () => {
    const pending = { kind: 'update_pending', message: 'An update is being installed.' };
    const { commands } = mockRebuild({ fail: { begin_rebuild: pending } });
    const { result, progress } = run();
    await expect(result).resolves.toEqual({
      kind: 'failed',
      message: pending.message,
      profileClosed: false,
    });
    expect(commands()).toEqual(['begin_rebuild']);
    expect(progress).toEqual([]);
  });

  test('a failed commit is reported, not aborted: Rust reopened the old database', async () => {
    const { commands } = mockRebuild({ fail: { commit_rebuild: DISK_FULL } });
    const { result } = run();
    await expect(result).resolves.toEqual({
      kind: 'failed',
      message: DISK_FULL.message,
      profileClosed: false,
    });
    expect(commands().at(-1)).toBe('commit_rebuild');
    expect(commands()).not.toContain('abort_rebuild');
  });

  test.each([
    [
      'profile_closed',
      'The disk is full. The profile was closed. Open it again from the profile list.',
    ],
    ['internal', 'Something went wrong inside Activity Vault.'],
  ])('a failed commit of kind %s says the profile is closed', async (kind, message) => {
    const { commands } = mockRebuild({ fail: { commit_rebuild: { kind, message } } });
    await expect(run().result).resolves.toEqual({ kind: 'failed', message, profileClosed: true });
    expect(commands()).not.toContain('abort_rebuild');
  });

  test('a damaged archived file is skipped as damaged and the rebuild goes on', async () => {
    const damaged = { kind: 'archive_damaged', message: 'The archived file ab no longer matches.' };
    const { sent, commands } = mockRebuild({
      beforeRead: (index) => {
        if (index === 0) throwValue(damaged);
      },
    });
    const { result, progress } = run();
    await expect(result).resolves.toEqual({ kind: 'done', counts: COUNTS });
    expect(commands()).toEqual([
      'begin_rebuild',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'commit_rebuild',
    ]);
    expect(sent[2]).toEqual([
      'skip_rebuilt_file',
      { sessionId: SESSION, index: 0, status: 'damaged' },
    ]);
    expect(progress.at(-1)).toEqual({ done: 3, total: 3 });
  });

  test('a failed skip of a damaged archived file still aborts', async () => {
    const damaged = { kind: 'archive_damaged', message: 'The archived file ab no longer matches.' };
    const { commands } = mockRebuild({
      fail: { skip_rebuilt_file: DISK_FULL },
      beforeRead: () => throwValue(damaged),
    });
    await expect(run().result).resolves.toEqual({
      kind: 'failed',
      message: DISK_FULL.message,
      profileClosed: false,
    });
    expect(commands()).toEqual([
      'begin_rebuild',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'abort_rebuild',
    ]);
  });

  test('a failed abort after a failure keeps the first message and says the profile closed', async () => {
    const { commands } = mockRebuild({
      fail: { insert_rebuilt_file: DISK_FULL, abort_rebuild: { kind: 'io', message: 'Busy.' } },
    });
    const { result } = run();
    await expect(result).resolves.toEqual({
      kind: 'failed',
      message: DISK_FULL.message,
      profileClosed: true,
    });
    expect(commands()).not.toContain('commit_rebuild');
  });

  test('cancel part way aborts after the current file and never commits', async () => {
    const controller = new AbortController();
    const { commands } = mockRebuild({
      beforeRead: (index) => {
        if (index === 1) controller.abort();
      },
    });
    const { result, progress } = run(controller.signal);
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
    expect(commands()).toEqual([
      'begin_rebuild',
      'read_rebuild_file',
      'insert_rebuilt_file',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'abort_rebuild',
    ]);
    expect(progress.at(-1)).toEqual({ done: 2, total: 3 });
  });

  test('cancel during the last file still aborts instead of committing', async () => {
    const controller = new AbortController();
    const { commands } = mockRebuild({
      beforeRead: (index) => {
        if (index === 2) controller.abort();
      },
    });
    await expect(run(controller.signal).result).resolves.toEqual({ kind: 'cancelled' });
    expect(commands()).not.toContain('commit_rebuild');
    expect(commands().at(-1)).toBe('abort_rebuild');
  });

  test('a cancel whose abort fails is a failure with the profile closed', async () => {
    const controller = new AbortController();
    controller.abort();
    const busy = { kind: 'io', message: 'The new database could not be deleted.' };
    const { commands } = mockRebuild({ fail: { abort_rebuild: busy } });
    await expect(run(controller.signal).result).resolves.toEqual({
      kind: 'failed',
      message: busy.message,
      profileClosed: true,
    });
    expect(commands()).toEqual(['begin_rebuild', 'abort_rebuild']);
  });

  test('a rejection that is not an ErrorPayload gives the internal message and aborts', async () => {
    const sent: string[] = [];
    mockIPC((cmd) => {
      sent.push(cmd);
      if (cmd === 'begin_rebuild') return { sessionId: SESSION, total: 1, fileKinds: ['fit'] };
      if (cmd === 'read_rebuild_file') throw new TypeError('bug');
      return null;
    });
    await expect(run().result).resolves.toEqual({
      kind: 'failed',
      message: expect.stringContaining('Something went wrong inside Activity Vault') as string,
      profileClosed: false,
    });
    expect(sent).toEqual(['begin_rebuild', 'read_rebuild_file', 'abort_rebuild']);
  });

  test('a bug in the file step still aborts, with a plain message', async () => {
    const { commands } = mockRebuild();
    vi.mocked(fileStep.processFile).mockRejectedValueOnce(new TypeError('bug'));
    await expect(run().result).resolves.toEqual({
      kind: 'failed',
      message: 'The rebuild stopped. The old database is still in use.',
      profileClosed: false,
    });
    expect(commands()).toEqual(['begin_rebuild', 'abort_rebuild']);
  });
});

describe('runRebuild with Garmin Connect JSON files (ADR-017)', () => {
  const JSON_FILES = [bytes('walk-gps-hr.fit'), new ArrayBuffer(1), new ArrayBuffer(1)];

  test('JSON files are stored by Rust, never read or decoded in the UI', async () => {
    const { sent, commands } = mockRebuild({
      files: JSON_FILES,
      kinds: ['fit', 'json', 'json'],
      json: { 2: { kind: 'not_activity' } },
    });
    await expect(run().result).resolves.toEqual({ kind: 'done', counts: COUNTS });
    expect(commands()).toEqual([
      'begin_rebuild',
      'read_rebuild_file',
      'insert_rebuilt_file',
      'insert_rebuilt_json',
      'insert_rebuilt_json',
      'commit_rebuild',
    ]);
    expect(sent[3]).toEqual(['insert_rebuilt_json', { sessionId: SESSION, index: 1 }]);
  });

  test('a damaged JSON copy is recorded as damaged and the rebuild goes on', async () => {
    const { sent, commands } = mockRebuild({
      files: JSON_FILES.slice(0, 2),
      kinds: ['json', 'fit'],
      fail: { insert_rebuilt_json: { kind: 'archive_damaged', message: 'Damaged.' } },
    });
    await expect(run().result).resolves.toEqual({ kind: 'done', counts: COUNTS });
    expect(commands()).toEqual([
      'begin_rebuild',
      'insert_rebuilt_json',
      'skip_rebuilt_file',
      'read_rebuild_file',
      'skip_rebuilt_file',
      'commit_rebuild',
    ]);
    expect(sent[2]).toEqual([
      'skip_rebuilt_file',
      { sessionId: SESSION, index: 0, status: 'damaged' },
    ]);
  });

  test('any other JSON failure stops the rebuild and keeps the old database', async () => {
    const { commands } = mockRebuild({
      files: JSON_FILES.slice(1),
      kinds: ['json', 'json'],
      fail: { insert_rebuilt_json: DISK_FULL },
    });
    await expect(run().result).resolves.toEqual({
      kind: 'failed',
      message: 'The disk is full.',
      profileClosed: false,
    });
    expect(commands()).toEqual(['begin_rebuild', 'insert_rebuilt_json', 'abort_rebuild']);
  });
});

describe('rebuildRows (design D5)', () => {
  test('lists every count with its label, for the result rows', () => {
    expect(
      rebuildRows({
        filesRead: 347,
        activityFilesStored: 40,
        activitiesStored: 44,
        monitoringStored: 300,
        jsonStored: 4,
        duplicatesSkipped: 1,
        damaged: 1,
        notActivity: 1,
      }),
    ).toEqual([
      { label: 'Original files read', value: 347 },
      { label: 'Activity files stored', value: 40 },
      { label: 'Monitoring files stored', value: 300 },
      { label: 'Garmin Connect files stored', value: 4 },
      { label: 'Duplicates skipped', value: 1 },
      { label: 'Damaged files', value: 1 },
      { label: 'Files with no activity', value: 1 },
      { label: 'Activities stored', value: 44 },
    ]);
  });

  test('the file rows add up to "Original files read"; "Activities stored" comes after them', () => {
    // Distinct values, so a missing or doubled row cannot add up by chance. A triathlon file
    // is one activity file and five activities.
    const rows = rebuildRows({
      filesRead: 1 + 2 + 4 + 8 + 16 + 32,
      activityFilesStored: 1,
      activitiesStored: 5,
      monitoringStored: 2,
      jsonStored: 4,
      duplicatesSkipped: 8,
      damaged: 16,
      notActivity: 32,
    });
    const [read, ...rest] = rows;
    const activities = rest.pop();
    expect(read?.label).toBe('Original files read');
    expect(rest.reduce((sum, row) => sum + row.value, 0)).toBe(read?.value);
    expect(activities).toEqual({ label: 'Activities stored', value: 5 });
  });
});

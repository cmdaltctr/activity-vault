import { readFileSync } from 'node:fs';

import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useState } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { RebuildCounts } from '../../../ipc/bindings/RebuildCounts';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { type Rebuild, useRebuild } from './use-rebuild';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Me',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [],
};
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COUNTS: RebuildCounts = {
  filesRead: 2,
  activityFilesStored: 1,
  activitiesStored: 1,
  monitoringStored: 0,
  jsonStored: 0,
  duplicatesSkipped: 0,
  damaged: 0,
  notActivity: 1,
};
// Synthetic fixtures made by scripts/make-fixtures.mjs.
const bytes = (name: string): ArrayBuffer =>
  Uint8Array.from(readFileSync(`fixtures/fit/${name}`)).buffer;
const FILES = [bytes('walk-gps-hr.fit'), bytes('settings.fit')];

/** Mocks the rebuild; the second file read waits until `release` is called. */
function mockRebuild(fail: Partial<Record<string, { kind: string; message: string }>> = {}) {
  const sent: string[] = [];
  const gate: { open?: () => void } = {};
  const held = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  mockIPC(async (cmd, args) => {
    sent.push(cmd);
    const failure = fail[cmd];
    if (failure) return throwValue(failure);
    switch (cmd) {
      case 'begin_rebuild':
        return { sessionId: SESSION, total: FILES.length, fileKinds: FILES.map(() => 'fit') };
      case 'read_rebuild_file': {
        const { index } = args as { index: number };
        if (index === 1) await held;
        return FILES[index];
      }
      case 'insert_rebuilt_file':
        return 'imported';
      case 'commit_rebuild':
        return COUNTS;
      default:
        return null;
    }
  });
  const release = () => {
    gate.open?.();
  };
  return { sent, release };
}

async function renderHook() {
  const onRebuilt = vi.fn();
  const onProfileClosed = vi.fn();
  const onRunningChange = vi.fn();
  const latest: { rebuild?: Rebuild; hide?: () => void } = {};
  function Probe() {
    latest.rebuild = useRebuild(PROFILE, { onRebuilt, onProfileClosed, onRunningChange });
    return null;
  }
  function Gate() {
    const [shown, setShown] = useState(true);
    latest.hide = () => {
      setShown(false);
    };
    return shown ? <Probe /> : null;
  }
  const { client } = await render(<Gate />);
  const rebuild = () => {
    if (!latest.rebuild) throw new Error('hook did not render');
    return latest.rebuild;
  };
  const leave = () => {
    act(() => latest.hide?.());
  };
  return { rebuild, leave, client, onRebuilt, onProfileClosed, onRunningChange };
}

test('asks first: nothing runs until the user confirms (spec "Rebuild": "and confirms")', async () => {
  const { sent } = mockRebuild();
  const { rebuild } = await renderHook();
  act(() => {
    rebuild().ask();
  });
  expect(rebuild().state).toEqual({ name: 'confirming' });
  act(() => {
    rebuild().dismiss();
  });
  expect(rebuild().state).toEqual({ name: 'idle' });
  expect(sent).toEqual([]);
});

test('leaving mid-run aborts the rebuild and never commits', async () => {
  const { sent, release } = mockRebuild();
  const { rebuild, leave, onRebuilt } = await renderHook();
  act(() => {
    rebuild().start();
  });
  await settle();
  expect(rebuild().state).toEqual({
    name: 'running',
    progress: { done: 1, total: 2 },
    isCancelling: false,
  });
  leave();
  release();
  await settle();
  expect(sent).toContain('abort_rebuild');
  expect(sent).not.toContain('commit_rebuild');
  expect(onRebuilt).not.toHaveBeenCalled();
});

test('cancel aborts after the current file and says the old database is kept', async () => {
  const { sent, release } = mockRebuild();
  const { rebuild } = await renderHook();
  act(() => {
    rebuild().start();
  });
  await settle();
  act(() => {
    rebuild().cancel();
  });
  expect(rebuild().state).toMatchObject({ name: 'running', isCancelling: true });
  release();
  await settle();
  expect(rebuild().state).toEqual({ name: 'cancelled' });
  expect(sent.at(-1)).toBe('abort_rebuild');
  expect(sent).not.toContain('commit_rebuild');
});

test('a finished rebuild shows the counts and refreshes every read of the profile', async () => {
  const { release } = mockRebuild();
  const { rebuild, client, onRebuilt } = await renderHook();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  act(() => {
    rebuild().start();
  });
  release();
  await settle();
  expect(rebuild().state).toEqual({ name: 'done', counts: COUNTS });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['profile', PROFILE.id] });
  expect(onRebuilt).toHaveBeenCalledOnce();
});

test('a failed step shows why and keeps the profile open', async () => {
  const { sent, release } = mockRebuild({
    insert_rebuilt_file: { kind: 'io', message: 'The disk is full.' },
  });
  const { rebuild, onProfileClosed, onRebuilt } = await renderHook();
  act(() => {
    rebuild().start();
  });
  release();
  await settle();
  expect(rebuild().state).toEqual({ name: 'failed', message: 'The disk is full.' });
  expect(sent).not.toContain('commit_rebuild');
  expect(onProfileClosed).not.toHaveBeenCalled();
  expect(onRebuilt).not.toHaveBeenCalled();
});

test('a failed commit that closed the profile tells the app', async () => {
  const closed = { kind: 'profile_closed', message: 'The swap failed. The profile was closed.' };
  const { release } = mockRebuild({ commit_rebuild: closed });
  const { rebuild, onProfileClosed } = await renderHook();
  act(() => {
    rebuild().start();
  });
  release();
  await settle();
  expect(onProfileClosed).toHaveBeenCalledWith(closed.message);
});

test('a failed commit that kept the old database open keeps the profile open', async () => {
  const { release } = mockRebuild({ commit_rebuild: { kind: 'io', message: 'The swap failed.' } });
  const { rebuild, onProfileClosed } = await renderHook();
  act(() => {
    rebuild().start();
  });
  release();
  await settle();
  expect(rebuild().state).toEqual({ name: 'failed', message: 'The swap failed.' });
  expect(onProfileClosed).not.toHaveBeenCalled();
});

test('start is ignored while a rebuild runs', async () => {
  const { sent, release } = mockRebuild();
  const { rebuild } = await renderHook();
  act(() => {
    rebuild().start();
    rebuild().start();
  });
  release();
  await settle();
  expect(sent.filter((cmd) => cmd === 'begin_rebuild')).toHaveLength(1);
});

test('tells the app while a rebuild runs, so it can hold the user on the page', async () => {
  const { release } = mockRebuild();
  const { rebuild, onRunningChange } = await renderHook();
  act(() => {
    rebuild().start();
  });
  await settle();
  expect(onRunningChange.mock.calls).toEqual([[true]]);
  release();
  await settle();
  expect(onRunningChange.mock.calls).toEqual([[true], [false]]);
  expect(rebuild().state).toEqual({ name: 'done', counts: COUNTS });
});

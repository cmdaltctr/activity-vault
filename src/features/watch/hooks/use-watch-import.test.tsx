import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { IpcError } from '../../../ipc/invoke';
import { throwValue } from '../../../ipc/test-helpers';
import { render } from '../../../test/render';
import { type WatchImport, useWatchImport, type WatchImportRunner } from './use-watch-import';
import { POLL_MS } from './use-watch-poll';

const ME = 'me';
const OWN: WatchStatus = {
  unitId: 1,
  model: 'fenix 3 HR',
  ownerId: ME,
  newFiles: 4,
  newMonitoringFiles: 0,
};
const FREE: WatchStatus = { ...OWN, unitId: 2, ownerId: null };
const ALEXS: WatchStatus = { ...OWN, unitId: 3, ownerId: 'alex' };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function mockDetect(watches: WatchStatus[]) {
  let calls = 0;
  mockIPC(() => {
    calls += 1;
    return watches;
  });
  return () => calls;
}

async function renderHook(isBusy = false) {
  const runner: WatchImportRunner = { isBusy, start: vi.fn(() => Promise.resolve()) };
  const latest: { hook?: WatchImport } = {};
  function Probe() {
    latest.hook = useWatchImport(ME, runner);
    return null;
  }
  await render(<Probe />);
  await flush();
  const hook = () => {
    if (!latest.hook) throw new Error('hook did not render');
    return latest.hook;
  };
  return { hook, start: runner.start };
}

test('a watch this profile owns imports at once, without linking', async () => {
  mockDetect([OWN]);
  const { hook, start } = await renderHook();
  const link = vi.fn(() => Promise.resolve());
  await act(() => hook().importWatch(OWN, link));
  expect(link).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledExactlyOnceWith({ kind: 'watch', unitId: 1 });
});

test('a free watch is linked first (spec profiles, "First import"), then imported', async () => {
  mockDetect([FREE]);
  const { hook, start } = await renderHook();
  // useWatchMove calls onLinked at once for a free watch.
  const link = vi.fn(() => {
    hook().onLinked();
    return Promise.resolve();
  });
  await act(() => hook().importWatch(FREE, link));
  expect(link).toHaveBeenCalledExactlyOnceWith(2, 'fenix 3 HR');
  expect(start).toHaveBeenCalledExactlyOnceWith({ kind: 'watch', unitId: 2 });
});

test("another profile's watch waits for the move to be confirmed before it imports", async () => {
  mockDetect([ALEXS]);
  const { hook, start } = await renderHook();
  const link = vi.fn(() => Promise.resolve());
  await act(() => hook().importWatch(ALEXS, link));
  expect(start).not.toHaveBeenCalled();
  act(() => {
    hook().onLinked();
  });
  expect(start).toHaveBeenCalledExactlyOnceWith({ kind: 'watch', unitId: 3 });
  // A second onLinked (for example a later link elsewhere) starts nothing.
  act(() => {
    hook().onLinked();
  });
  expect(start).toHaveBeenCalledOnce();
});

test('onLinked with no watch waiting starts nothing', async () => {
  mockDetect([]);
  const { hook, start } = await renderHook();
  act(() => {
    hook().onLinked();
  });
  expect(start).not.toHaveBeenCalled();
});

test('a failed link shows its message', async () => {
  mockDetect([FREE]);
  const { hook, start } = await renderHook();
  const link = () => Promise.reject(new IpcError({ kind: 'io', message: 'Could not save.' }));
  await act(() => hook().importWatch(FREE, link));
  expect(hook().linkProblem).toBe('Could not save.');
  // It sits beside the watch items; it is not the "Removable Volumes" problem.
  expect(hook().problem).toBeNull();
  expect(hook().items).toHaveLength(1);
  expect(start).not.toHaveBeenCalled();
});

test('a link error goes when its watch is removed (spec "Watch removed")', async () => {
  let watches = [FREE];
  mockIPC(() => watches);
  const { hook } = await renderHook();
  const link = () => Promise.reject(new IpcError({ kind: 'io', message: 'Could not save.' }));
  await act(() => hook().importWatch(FREE, link));
  expect(hook().linkProblem).toBe('Could not save.');

  watches = [];
  await flush(POLL_MS);
  expect(hook().items).toEqual([]);
  expect(hook().linkProblem).toBeNull();
  // Plugging the same watch in again does not bring the old error back.
  watches = [FREE];
  await flush(POLL_MS);
  expect(hook().items).toHaveLength(1);
  expect(hook().linkProblem).toBeNull();
});

test('a link error stays while its watch is mounted and goes with that watch only', async () => {
  let watches = [OWN, FREE];
  mockIPC(() => watches);
  const { hook } = await renderHook();
  const link = () => Promise.reject(new IpcError({ kind: 'io', message: 'Could not save.' }));
  await act(() => hook().importWatch(FREE, link));
  await flush(POLL_MS);
  expect(hook().linkProblem).toBe('Could not save.');

  watches = [OWN];
  await flush(POLL_MS);
  expect(hook().linkProblem).toBeNull();
});

test('trying the import again clears the last link error', async () => {
  mockDetect([FREE]);
  const { hook } = await renderHook();
  const fail = () => Promise.reject(new IpcError({ kind: 'io', message: 'Could not save.' }));
  await act(() => hook().importWatch(FREE, fail));
  expect(hook().linkProblem).toBe('Could not save.');
  await act(() => hook().importWatch(FREE, () => Promise.resolve()));
  expect(hook().linkProblem).toBeNull();
});

test('banner items come from the poll', async () => {
  mockDetect([OWN]);
  const { hook } = await renderHook();
  expect(hook().items.map((item) => item.text)).toEqual(['fenix 3 HR: 4 new activities']);
});

test('the poll\'s "Removable Volumes" message is shown', async () => {
  const message = 'Allow "Removable Volumes" for Activity Vault.';
  mockIPC(() => throwValue({ kind: 'volume_access_denied', message }));
  const { hook } = await renderHook();
  expect(hook().problem).toBe(message);
});

test('the poll pauses while an import runs', async () => {
  const calls = mockDetect([OWN]);
  await renderHook(true);
  await flush(POLL_MS * 3);
  expect(calls()).toBe(0);
});

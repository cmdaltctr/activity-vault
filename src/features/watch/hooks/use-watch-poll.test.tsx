import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { vi } from 'vitest';

import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render } from '../../../test/render';
import { POLL_MS, useWatchPoll, type WatchPoll } from './use-watch-poll';

const FENIX: WatchStatus = {
  unitId: 1,
  model: 'fenix 3 HR',
  ownerId: 'me',
  newFiles: 4,
  newMonitoringFiles: 0,
};
const DENIED = {
  kind: 'volume_access_denied',
  message: 'macOS denied access to the watch. Allow "Removable Volumes" in System Settings.',
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Lets the mocked IPC promise and React updates settle under fake timers. */
async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function mockDetect(reply: () => WatchStatus[]) {
  let calls = 0;
  mockIPC((cmd) => {
    if (cmd !== 'detect_watches') return throwValue({ kind: 'internal', message: cmd });
    calls += 1;
    return reply();
  });
  return () => calls;
}

async function renderPoll(isPaused = false) {
  const latest: { poll?: WatchPoll; setPaused?: (paused: boolean) => void } = {};
  function Probe() {
    const [paused, setPaused] = useState(isPaused);
    latest.setPaused = setPaused;
    latest.poll = useWatchPoll(paused);
    return null;
  }
  const rendered = await render(<Probe />);
  const poll = () => {
    if (!latest.poll) throw new Error('hook did not render');
    return latest.poll;
  };
  const setPaused = (paused: boolean) => {
    act(() => latest.setPaused?.(paused));
  };
  return { poll, setPaused, ...rendered };
}

test('polls at once, then every 3 seconds (spec: detect within 5 seconds)', async () => {
  const calls = mockDetect(() => [FENIX]);
  const { poll } = await renderPoll();
  await flush();
  expect(calls()).toBe(1);
  expect(poll().watches).toEqual([FENIX]);
  await flush(POLL_MS - 1);
  expect(calls()).toBe(1);
  await flush(1);
  expect(calls()).toBe(2);
  expect(POLL_MS).toBe(3000);
});

test('a removed watch disappears at the next poll', async () => {
  let mounted = [FENIX];
  mockDetect(() => mounted);
  const { poll } = await renderPoll();
  await flush();
  mounted = [];
  await flush(POLL_MS);
  expect(poll().watches).toEqual([]);
});

test('volume_access_denied gives the "Removable Volumes" message, and it clears again', async () => {
  let denied = true;
  mockDetect(() => (denied ? throwValue(DENIED) : [FENIX]));
  const { poll } = await renderPoll();
  await flush();
  expect(poll()).toMatchObject({ watches: [], problem: DENIED.message });
  denied = false;
  await flush(POLL_MS);
  expect(poll()).toMatchObject({ watches: [FENIX], problem: null });
});

test('any other failure hides the banner without a message', async () => {
  mockDetect(() => throwValue({ kind: 'io', message: 'disk' }));
  const { poll } = await renderPoll();
  await flush();
  expect(poll()).toMatchObject({ watches: [], problem: null });
});

test('paused: no poll; resumed: polls at once', async () => {
  const calls = mockDetect(() => [FENIX]);
  const { setPaused } = await renderPoll(true);
  await flush(POLL_MS * 3);
  expect(calls()).toBe(0);
  setPaused(false);
  await flush();
  expect(calls()).toBe(1);
  setPaused(true);
  await flush(POLL_MS * 3);
  expect(calls()).toBe(1);
});

test('unmount (profile closed) stops the poll', async () => {
  const calls = mockDetect(() => [FENIX]);
  const { unmount } = await renderPoll();
  await flush();
  unmount();
  await flush(POLL_MS * 3);
  expect(calls()).toBe(1);
});

test('unmount while a poll is in flight: no poll after it answers', async () => {
  let calls = 0;
  mockIPC(async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return [FENIX];
  });
  const { unmount } = await renderPoll();
  await flush(500);
  unmount();
  await flush(POLL_MS * 5);
  expect(calls).toBe(1);
});

test('a slow poll is not overlapped by the next one', async () => {
  let pending = 0;
  let most = 0;
  mockIPC(async () => {
    pending += 1;
    most = Math.max(most, pending);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 2));
    pending -= 1;
    return [FENIX];
  });
  await renderPoll();
  await flush(POLL_MS * 10);
  expect(most).toBe(1);
});

test('isChecking is true while the first poll is in flight and false once settled', async () => {
  mockIPC(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return [FENIX];
  });
  const { poll } = await renderPoll();
  expect(poll().isChecking).toBe(true);
  await flush(100);
  expect(poll().isChecking).toBe(false);
  expect(poll().watches).toEqual([FENIX]);
});

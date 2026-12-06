import { mockIPC } from '@tauri-apps/api/mocks';
import { act, type ReactNode } from 'react';
import { expect, test } from 'vitest';

import type { UpdateInfo } from '../../../ipc/bindings/UpdateInfo';
import type { UpdateProgress } from '../../../ipc/bindings/UpdateProgress';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { UpdatesProvider } from '../components/UpdatesProvider';
import { type Updates, useUpdates } from './use-updates';

const INFO: UpdateInfo = { version: '1.3.0', currentVersion: '1.2.0', notes: 'Faster import.' };
const OFFLINE = { kind: 'update_check_failed', message: 'Could not reach the release feed.' };

/** The part of the wrapper's `Channel` the test uses (tests may not import @tauri-apps/api/core). */
interface ProgressChannel {
  onmessage: (progress: UpdateProgress) => void;
}

type Reply = UpdateInfo | null | { kind: string; message: string };

interface Mock {
  /** Replies to `check_for_update`, one per call; the last repeats. */
  checks: Reply[];
  /** `install_update` waits until the test calls `finish`. */
  install?: { kind: string; message: string } | null;
}

function isFailure(reply: Reply): reply is { kind: string; message: string } {
  return reply !== null && 'kind' in reply;
}

function mockUpdates({ checks, install = null }: Mock) {
  const sent: string[] = [];
  // The wrapper's Channel; the test only calls its `onmessage`, as Rust would.
  const held: { channel?: ProgressChannel; finish?: () => void } = {};
  let call = 0;
  mockIPC(async (cmd, args) => {
    sent.push(cmd);
    if (cmd === 'check_for_update') {
      const reply = checks[Math.min(call, checks.length - 1)] ?? null;
      call += 1;
      return isFailure(reply) ? throwValue(reply) : reply;
    }
    if (cmd === 'install_update') {
      held.channel = (args as { onProgress: ProgressChannel }).onProgress;
      await new Promise<void>((resolve) => {
        held.finish = resolve;
      });
      return install ? throwValue(install) : null;
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  return { sent, held };
}

async function renderHook() {
  const latest: { updates?: Updates } = {};
  function Probe() {
    latest.updates = useUpdates();
    return null;
  }
  const wrap = (child: ReactNode) => <UpdatesProvider>{child}</UpdatesProvider>;
  await render(wrap(<Probe />));
  await settle();
  return () => {
    if (!latest.updates) throw new Error('hook did not render');
    return latest.updates;
  };
}

test('the launch check finds a newer version (spec "Newer version exists")', async () => {
  const { sent } = mockUpdates({ checks: [INFO] });
  const updates = await renderHook();
  expect(updates().state.phase).toEqual({ name: 'available', info: INFO });
  expect(sent).toEqual(['check_for_update']);
});

test('the launch check runs once', async () => {
  const { sent } = mockUpdates({ checks: [null] });
  await renderHook();
  await settle();
  expect(sent).toEqual(['check_for_update']);
});

test('an offline launch check shows nothing (spec "Offline")', async () => {
  mockUpdates({ checks: [OFFLINE] });
  const updates = await renderHook();
  expect(updates().state.phase).toEqual({ name: 'idle' });
});

test('"Check for updates" with no newer version says so (spec "Manual check, up to date")', async () => {
  mockUpdates({ checks: [OFFLINE, null] });
  const updates = await renderHook();
  await act(() => updates().check());
  expect(updates().state.phase).toEqual({ name: 'latest' });
});

test('"Check for updates" offline shows the reason', async () => {
  mockUpdates({ checks: [null, OFFLINE] });
  const updates = await renderHook();
  await act(() => updates().check());
  expect(updates().state.phase).toEqual({ name: 'check_failed', message: OFFLINE.message });
});

test('"Update and restart" shows download progress (spec "Update and restart")', async () => {
  const { held, sent } = mockUpdates({ checks: [INFO] });
  const updates = await renderHook();
  act(() => {
    updates().install();
  });
  await settle();
  expect(updates().state.phase).toEqual({ name: 'installing', info: INFO, progress: null });
  act(() => {
    held.channel?.onmessage({ downloaded: 50, total: 200 });
  });
  expect(updates().state.phase).toEqual({
    name: 'installing',
    info: INFO,
    progress: { downloaded: 50, total: 200 },
  });
  expect(sent).toEqual(['check_for_update', 'install_update']);
});

test('a failed download offers "Try again", which installs again (spec "Download fails")', async () => {
  const failed = { kind: 'update_failed', message: 'Update failed.' };
  const { held, sent } = mockUpdates({ checks: [INFO], install: failed });
  const updates = await renderHook();
  act(() => {
    updates().install();
  });
  await settle();
  await act(async () => {
    held.finish?.();
    await Promise.resolve();
  });
  await settle();
  expect(updates().state.phase).toEqual({
    name: 'install_failed',
    info: INFO,
    failure: { title: 'Update failed', message: failed.message, canRetry: true },
  });
  act(() => {
    updates().install();
  });
  await settle();
  expect(sent.filter((cmd) => cmd === 'install_update')).toHaveLength(2);
});

test('a second "Update and restart" while one installs sends nothing', async () => {
  const { sent, held } = mockUpdates({ checks: [INFO] });
  const updates = await renderHook();
  // Two clicks before React draws the progress: the second must not start a second install.
  act(() => {
    updates().install();
    updates().install();
  });
  await settle();
  expect(sent.filter((cmd) => cmd === 'install_update')).toHaveLength(1);
  expect(updates().state.phase).toMatchObject({ name: 'installing' });
  held.finish?.();
  await settle();
});

test('"Later" hides the notice and keeps the update for Settings', async () => {
  mockUpdates({ checks: [INFO] });
  const updates = await renderHook();
  act(() => {
    updates().later();
  });
  expect(updates().state).toEqual({
    phase: { name: 'available', info: INFO },
    isNoticeHidden: true,
  });
});

test('useUpdates outside the provider is a programming error', async () => {
  function Bare() {
    useUpdates();
    return null;
  }
  const error = await render(<Bare />).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
});

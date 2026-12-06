import { Channel } from '@tauri-apps/api/core';
import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import { appInfo } from './app';
import type { UpdateProgress } from './bindings/UpdateProgress';
import { checkForUpdate, installUpdate } from './updates';
import { detectWatches } from './watch';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const noProgress = (): void => undefined;

const cases: WrapperCase[] = [
  ['checkForUpdate', () => checkForUpdate(), 'check_for_update', {}],
  [
    'installUpdate',
    () => installUpdate(noProgress),
    'install_update',
    { onProgress: expect.any(Channel) as unknown },
  ],
  ['appInfo', () => appInfo(), 'app_info', {}],
  ['detectWatches', () => detectWatches(), 'detect_watches', {}],
];

describe('update, app and watch wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('installUpdate hands its progress callback to the channel', async () => {
    let sent: unknown;
    mockIPC((_cmd, payload) => {
      sent = (payload as { onProgress: unknown }).onProgress;
      return null;
    });
    const seen: UpdateProgress[] = [];
    await installUpdate((progress) => seen.push(progress));
    expect(sent).toBeInstanceOf(Channel);
    (sent as Channel<UpdateProgress>).onmessage({ downloaded: 10, total: null });
    expect(seen).toEqual([{ downloaded: 10, total: null }]);
  });

  it.each([
    ['app_not_in_applications', 'Move it to the Applications folder.'],
    ['update_failed', 'Update failed.'],
    ['update_not_verified', 'Update could not be verified.'],
  ])('installUpdate passes %s on as an IpcError', async (kind, message) => {
    await expectIpcError(() => installUpdate(noProgress), { kind, message });
  });

  it('detectWatches passes access denied on as an IpcError', async () => {
    await expectIpcError(() => detectWatches(), {
      kind: 'volume_access_denied',
      message: 'Allow "Removable Volumes" for Activity Vault.',
    });
  });
});

import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import { expectIpcError, expectSends } from './test-helpers';
import { detectWatches, ejectWatch, openRepositoryUrl, openWatchAccessSettings } from './watch';

const UNIT = 3_900_000_001;

describe('watch IPC wrappers', () => {
  it('detectWatches sends detect_watches', async () => {
    await expectSends(() => detectWatches(), 'detect_watches', {});
  });

  it('void watch commands send the expected names and arguments', async () => {
    const sent: [string, unknown][] = [];
    mockIPC((cmd, payload) => {
      sent.push([cmd, payload]);
      return null;
    });
    await openWatchAccessSettings();
    await ejectWatch(UNIT);
    await openRepositoryUrl();
    expect(sent).toEqual([
      ['open_watch_access_settings', {}],
      ['eject_watch', { unitId: UNIT }],
      ['open_repository_url', {}],
    ]);
  });

  it('rejects ejectWatch with IpcError on busy or disconnected watch', async () => {
    await expectIpcError(() => ejectWatch(UNIT), {
      kind: 'invalid_input',
      message: 'Wait for the current watch operation to finish before ejecting.',
    });
  });
});

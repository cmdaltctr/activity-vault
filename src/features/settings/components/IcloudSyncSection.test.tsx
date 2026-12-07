import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { describe, expect, test } from 'vitest';

import type { IcloudSyncStatus } from '../../../ipc/bindings/IcloudSyncStatus';
import { render, settle } from '../../../test/render';
import { IcloudSyncSection } from './IcloudSyncSection';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';

describe('IcloudSyncSection', () => {
  test('shows auto-sync enabled by default and persists disabling auto-sync or iCloud sync', async () => {
    let current: IcloudSyncStatus = {
      available: true,
      enabled: true,
      autoSync: true,
      hasBackupFolder: true,
      remoteProfiles: 1,
      remoteArchiveFiles: 12,
      remoteSnapshots: 2,
    };
    const savedCalls: { enabled: boolean; autoSync: boolean }[] = [];
    let syncCalls = 0;

    mockIPC((cmd, args) => {
      if (cmd === 'icloud_sync_status') return current;
      if (cmd === 'set_icloud_sync_settings') {
        const next = args as { enabled: boolean; autoSync: boolean };
        savedCalls.push(next);
        current = { ...current, enabled: next.enabled, autoSync: next.autoSync };
        return current;
      }
      if (cmd === 'sync_icloud_backup') {
        syncCalls += 1;
        return null;
      }
      return null;
    });

    const { container } = await render(<IcloudSyncSection profileId={PROFILE_ID} />);
    await settle();

    expect(container.textContent).toContain('Auto-sync on');
    const switches = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(switches).toHaveLength(2);
    expect(switches[0]?.checked).toBe(true);
    expect(switches[1]?.checked).toBe(true);

    // Disable auto-sync while keeping iCloud sync enabled (manual sync remains available).
    await act(async () => {
      switches[1]?.click();
      await settle();
    });
    expect(savedCalls[0]).toEqual({ enabled: true, autoSync: false });
    expect(container.textContent).toContain('Manual sync');
    const syncButtonAfterAutoOff = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Sync now'),
    );
    expect(syncButtonAfterAutoOff?.disabled).toBe(false);
    expect(syncButtonAfterAutoOff?.getAttribute('aria-disabled')).not.toBe('true');

    // Disable iCloud Drive sync completely: Sync now becomes disabled and ignores clicks.
    await act(async () => {
      switches[0]?.click();
      await settle();
    });
    expect(savedCalls[1]).toEqual({ enabled: false, autoSync: false });
    expect(container.textContent).toContain('Disabled');
    const syncButtonAfterDisable = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Sync now'),
    );
    expect(
      syncButtonAfterDisable?.disabled === true ||
        syncButtonAfterDisable?.getAttribute('aria-disabled') === 'true',
    ).toBe(true);
    await act(async () => {
      syncButtonAfterDisable?.click();
      await settle();
    });
    expect(syncCalls).toBe(0);
  });
});

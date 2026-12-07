import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import {
  icloudSyncStatus,
  openIcloudBackupFolder,
  setIcloudSyncSettings,
  syncIcloudBackup,
} from './icloud';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const cases: WrapperCase[] = [
  ['icloudSyncStatus', () => icloudSyncStatus(), 'icloud_sync_status', {}],
  [
    'setIcloudSyncSettings',
    () => setIcloudSyncSettings(true, false),
    'set_icloud_sync_settings',
    { enabled: true, autoSync: false },
  ],
  ['syncIcloudBackup', () => syncIcloudBackup(), 'sync_icloud_backup', {}],
];

describe('iCloud IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('openIcloudBackupFolder invokes open_icloud_backup_folder', async () => {
    const sent: string[] = [];
    mockIPC((cmd) => {
      sent.push(cmd);
      return null;
    });
    await openIcloudBackupFolder();
    expect(sent).toEqual(['open_icloud_backup_folder']);
  });

  it('surfaces typed IPC errors from syncIcloudBackup', async () => {
    await expectIpcError(() => syncIcloudBackup(), {
      kind: 'invalid_input',
      message: 'iCloud Drive sync is disabled.',
    });
  });
});

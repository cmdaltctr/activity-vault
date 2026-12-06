import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test } from 'vitest';

import type { IcloudSyncOutcome } from '../../../ipc/bindings/IcloudSyncOutcome';
import type { IcloudSyncStatus } from '../../../ipc/bindings/IcloudSyncStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { IcloudSyncSection } from './IcloudSyncSection';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';

test('disables Sync with iCloud when iCloud Drive is unavailable', async () => {
  const unavailable: IcloudSyncStatus = {
    available: false,
    hasBackupFolder: false,
    remoteProfiles: 0,
    remoteArchiveFiles: 0,
    remoteSnapshots: 0,
  };
  mockIPC((cmd) => {
    if (cmd === 'icloud_sync_status') return unavailable;
    return throwValue({ kind: 'internal', message: cmd });
  });

  const { container } = await render(<IcloudSyncSection profileId={PROFILE_ID} />);
  await settle();

  expect(container.textContent).toContain('Not available');
  const syncBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Sync with iCloud',
  );
  expect(syncBtn?.getAttribute('aria-disabled')).toBe('true');
});

test('syncs with iCloud Drive, prompts rebuild when archives are pulled, and opens Finder', async () => {
  const sent: string[] = [];
  const available: IcloudSyncStatus = {
    available: true,
    hasBackupFolder: true,
    remoteProfiles: 1,
    remoteArchiveFiles: 12,
    remoteSnapshots: 2,
  };
  const outcome: IcloudSyncOutcome = {
    profilesPushed: 0,
    profilesPulled: 0,
    archivesPushed: 0,
    archivesPulled: 3,
    snapshotsPushed: 1,
    snapshotsPulled: 0,
    profilesNeedingRebuild: [PROFILE_ID],
  };

  mockIPC((cmd) => {
    sent.push(cmd);
    if (cmd === 'icloud_sync_status') return available;
    if (cmd === 'sync_icloud_backup') return outcome;
    if (cmd === 'open_icloud_backup_folder') return null;
    return throwValue({ kind: 'internal', message: cmd });
  });

  const { container } = await render(<IcloudSyncSection profileId={PROFILE_ID} />);
  await settle();

  expect(container.textContent).toContain('1 profile · 12 activity files · 2 watch backups');

  const syncBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Sync with iCloud',
  );
  act(() => {
    syncBtn?.click();
  });
  await settle();

  expect(sent).toContain('sync_icloud_backup');
  expect(container.textContent).toContain(
    'Downloaded 0 profiles, 3 activity files, 0 watch backups',
  );
  expect(container.textContent).toContain('Run Rebuild database below to load them.');

  const finderBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Open in Finder',
  );
  act(() => {
    finderBtn?.click();
  });
  await settle();

  expect(sent).toContain('open_icloud_backup_folder');
});

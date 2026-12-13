import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { RestorePlan } from '../../../ipc/bindings/RestorePlan';
import type { SnapshotSummary } from '../../../ipc/bindings/SnapshotSummary';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { WatchBackupsSection } from './WatchBackupsSection';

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
  watches: [{ unitId: 3_900_000_001, model: 'fenix 3 HR', autoBackup: false }],
};

const SNAPSHOT: SnapshotSummary = {
  id: '2026-12-06T105045',
  unitId: 3_900_000_001,
  model: 'fenix 3 HR',
  firmware: '540',
  createdAt: '2026-12-06T105045',
  createdAtUtc: 1_796_554_245,
  fileCount: 12,
  totalBytes: 4096,
  changedDuringBackup: [],
  status: 'verified',
};

const MOUNTED: WatchStatus = {
  unitId: 3_900_000_001,
  model: 'fenix 3 HR',
  ownerId: PROFILE.id,
  newFiles: 0,
  newMonitoringFiles: 0,
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('disables "Back up watch" with "Plug in your watch" when unmounted and wires auto-backup toggle', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'list_watch_snapshots') return [SNAPSHOT];
    if (cmd === 'list_activities') return [];
    if (cmd === 'set_watch_auto_backup') {
      return {
        ...PROFILE,
        watches: [{ unitId: 3_900_000_001, model: 'fenix 3 HR', autoBackup: true }],
      };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onProfileChanged = vi.fn();
  const accessWarning = 'Allow "Removable Volumes" for Activity Vault in System Settings.';
  const { container } = await render(
    <WatchBackupsSection
      profile={PROFILE}
      mountedWatches={[]}
      watchProblem={accessWarning}
      onProfileChanged={onProfileChanged}
    />,
  );
  await settle();

  expect(container.textContent).toContain(accessWarning);
  expect(container.textContent).toContain('Plug in your watch');
  const backupBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Back up watch',
  );
  expect(backupBtn?.getAttribute('aria-disabled')).toBe('true');

  const toggle = container.querySelector('input[type="checkbox"]');
  expect(toggle).not.toBeNull();
  act(() => {
    (toggle as HTMLInputElement).click();
  });
  await settle();

  expect(sent).toContainEqual([
    'set_watch_auto_backup',
    { id: PROFILE.id, unitId: 3_900_000_001, enabled: true },
  ]);
  expect(onProfileChanged).toHaveBeenCalledOnce();
});

test('Restore dialog leaves Sport profiles unticked by default and previews files in GARMIN/NEWFILES', async () => {
  const sent: [string, unknown][] = [];
  const plan: RestorePlan = {
    snapshotId: SNAPSHOT.id,
    model: 'fenix 3 HR',
    groups: ['settings', 'locations', 'records', 'totals'],
    fileNames: ['SETTINGS.FIT', 'LOCATIONS.FIT'],
    totalBytes: 2048,
  };
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'list_watch_snapshots') return [SNAPSHOT];
    if (cmd === 'list_activities') return [];
    if (cmd === 'plan_watch_restore') return plan;
    if (cmd === 'restore_watch_snapshot') {
      return { snapshotId: SNAPSHOT.id, writtenFiles: ['SETTINGS.FIT', 'LOCATIONS.FIT'] };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <WatchBackupsSection profile={PROFILE} mountedWatches={[MOUNTED]} onProfileChanged={vi.fn()} />,
  );
  await settle();

  const restoreBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Restore',
  );
  act(() => {
    restoreBtn?.click();
  });
  await settle();
  await settle();

  const checkboxes = [...document.body.querySelectorAll('dialog input[type="checkbox"]')];
  const checkedValues = checkboxes
    .filter((box) => (box as HTMLInputElement).checked)
    .map((box) => box.getAttribute('value'));
  expect(checkedValues).not.toContain('sports');
  expect(document.body.textContent).toContain('2 file(s)');
  expect(document.body.textContent).toContain('GARMIN/NEWFILES');

  const confirmBtn = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Restore to watch',
  );
  act(() => {
    confirmBtn?.click();
  });
  await settle();

  expect(sent).toContainEqual([
    'restore_watch_snapshot',
    expect.objectContaining({
      unitId: 3_900_000_001,
      snapshotId: SNAPSHOT.id,
      groups: ['settings', 'locations', 'records', 'totals'],
    }),
  ]);
  expect(document.body.textContent).toContain('Eject the watch cleanly from Finder');
});

test('shows watchProblem and WatchAccessCard even when profile has no linked watches yet', async () => {
  const sent: string[] = [];
  mockIPC((cmd) => {
    sent.push(cmd);
    return null;
  });

  const emptyProfile: Profile = { ...PROFILE, watches: [] };
  const accessWarning = 'Allow "Removable Volumes" for Activity Vault in System Settings.';
  const { container } = await render(
    <WatchBackupsSection
      profile={emptyProfile}
      mountedWatches={[]}
      watchProblem={accessWarning}
      onProfileChanged={vi.fn()}
    />,
  );
  await settle();

  expect(container.textContent).toContain(accessWarning);
  expect(container.textContent).toContain('Watch access (macOS)');
  expect(container.textContent).toContain(
    'Link a Garmin watch during import to back up and restore its files.',
  );

  const grantBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Grant access',
  );
  expect(grantBtn).toBeDefined();
  act(() => {
    grantBtn?.click();
  });
  await settle();

  expect(sent).toContain('open_watch_access_settings');
});

test('shows Connecting... while the first watch scan is in flight', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_watch_snapshots') return [];
    if (cmd === 'list_activities') return [];
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <WatchBackupsSection
      profile={PROFILE}
      mountedWatches={[]}
      isCheckingWatches
      onProfileChanged={vi.fn()}
    />,
  );
  await settle();

  expect(container.textContent).toContain('Connecting...');
  expect(container.textContent).toContain('Checking watch connection...');
  expect(container.textContent).not.toContain('Not plugged in');
});

test('Grant access shows polling feedback and offers Restart app after 15 seconds', async () => {
  vi.useFakeTimers();
  const sent: string[] = [];
  mockIPC((cmd) => {
    sent.push(cmd);
    return null;
  });

  const emptyProfile: Profile = { ...PROFILE, watches: [] };
  const accessWarning = 'Allow "Removable Volumes" for Activity Vault in System Settings.';
  const { container } = await render(
    <WatchBackupsSection
      profile={emptyProfile}
      mountedWatches={[]}
      watchProblem={accessWarning}
      onProfileChanged={vi.fn()}
    />,
  );

  const grantBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Grant access',
  );
  act(() => {
    grantBtn?.click();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

  expect(sent).toContain('open_watch_access_settings');
  expect(container.textContent).toContain('Waiting for macOS access...');

  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });

  expect(container.textContent).toContain('Restart Activity Vault to apply it.');
  const restartBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Restart app',
  );
  expect(restartBtn).toBeDefined();
  act(() => {
    restartBtn?.click();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

  expect(sent).toContain('restart_app');
});

test('Download exports a snapshot zip and shows the saved banner', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'list_watch_snapshots') return [SNAPSHOT];
    if (cmd === 'list_activities') return [];
    if (cmd === 'export_watch_snapshot') {
      return { fileName: 'watch-backup.zip', fileCount: 12, totalBytes: 4096 };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <WatchBackupsSection profile={PROFILE} mountedWatches={[]} onProfileChanged={vi.fn()} />,
  );
  await settle();

  const downloadBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Download',
  );
  expect(downloadBtn).toBeDefined();
  act(() => {
    downloadBtn?.click();
  });
  await settle();

  expect(sent).toContainEqual([
    'export_watch_snapshot',
    { unitId: 3_900_000_001, snapshotId: SNAPSHOT.id },
  ]);
  expect(container.textContent).toContain('Saved watch-backup.zip');
  expect(container.textContent).toContain('12 files');
});

test('Back up watch displays live progress bar and percentage while copying', async () => {
  let resolveBackup: ((value: SnapshotSummary) => void) | undefined;
  let channel: { onmessage: (msg: unknown) => void } | undefined;
  mockIPC((cmd, args) => {
    if (cmd === 'list_watch_snapshots') return [];
    if (cmd === 'list_activities') return [];
    if (cmd === 'take_watch_snapshot') {
      channel = (args as { onProgress: { onmessage: (msg: unknown) => void } }).onProgress;
      return new Promise<SnapshotSummary>((resolve) => {
        resolveBackup = resolve;
      });
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <WatchBackupsSection profile={PROFILE} mountedWatches={[MOUNTED]} onProfileChanged={vi.fn()} />,
  );
  await settle();

  const backupBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Back up watch',
  );
  act(() => {
    backupBtn?.click();
  });
  await settle();

  expect(container.textContent).toContain('Scanning watch files...');
  act(() => {
    channel?.onmessage({ phase: 'copying', done: 200, total: 400 });
  });
  expect(container.textContent).toContain('Copying watch files (200 / 400)');
  expect(container.textContent).toContain('38%');

  act(() => {
    resolveBackup?.(SNAPSHOT);
  });
  await settle();
  expect(container.textContent).not.toContain('Copying watch files');
});

test('delete bin icon opens confirmation popup and deletes snapshot on confirm', async () => {
  let deleted: { unitId: number; snapshotId: string } | null = null;
  let listCalls = 0;
  mockIPC((cmd, args) => {
    if (cmd === 'list_watch_snapshots') {
      listCalls += 1;
      return deleted === null ? [SNAPSHOT] : [];
    }
    if (cmd === 'list_activities') return [];
    if (cmd === 'delete_watch_snapshot') {
      deleted = args as { unitId: number; snapshotId: string };
      return null;
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <WatchBackupsSection profile={PROFILE} mountedWatches={[]} onProfileChanged={vi.fn()} />,
  );
  await settle();

  const deleteIconBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Delete backup"]',
  );
  expect(deleteIconBtn).not.toBeNull();
  act(() => {
    deleteIconBtn?.click();
  });
  await settle();

  expect(document.body.textContent).toContain('Delete watch backup?');
  const cancelBtn = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Cancel',
  );
  act(() => {
    cancelBtn?.click();
  });
  await settle();
  expect(deleted).toBeNull();

  act(() => {
    deleteIconBtn?.click();
  });
  await settle();
  const confirmBtn = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Delete backup',
  );
  expect(confirmBtn).not.toBeNull();
  act(() => {
    confirmBtn?.click();
  });
  await settle();

  expect(deleted).toEqual({ unitId: 3_900_000_001, snapshotId: SNAPSHOT.id });
  expect(listCalls).toBeGreaterThanOrEqual(2);
  expect(container.textContent).toContain('No snapshots saved for this watch yet.');
});

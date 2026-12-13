import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test, vi } from 'vitest';

import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { render, settle } from '../../../test/render';
import type { ImportPhase, ImportRunner } from '../../import/hooks/use-import-runner';
import type { WatchImport } from '../hooks/use-watch-import';
import { bannerItems } from '../lib/watch-banner';
import { WatchBanner } from './WatchBanner';

const FENIX: WatchStatus = {
  unitId: 1,
  model: 'fenix 3 HR',
  ownerId: 'me',
  newFiles: 4,
  newMonitoringFiles: 0,
};

function runner(phase: ImportPhase = { name: 'idle' }): ImportRunner {
  return {
    phase,
    isBusy: phase.name === 'scanning' || phase.name === 'importing',
    start: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    isChooserOpen: false,
    openChooser: vi.fn(),
    closeChooser: vi.fn(),
  };
}

function watch(
  watches: WatchStatus[],
  problem: string | null = null,
  linkProblem: string | null = null,
): WatchImport {
  return {
    watches,
    items: bannerItems(watches, 'me'),
    problem,
    linkProblem,
    isChecking: false,
    importWatch: vi.fn(() => Promise.resolve()),
    onLinked: vi.fn(),
  };
}

const buttons = (container: HTMLElement) =>
  [...container.querySelectorAll('button')].map((b) => b.textContent);

test('new activities: the text and an Import button that imports this watch', async () => {
  const state = watch([FENIX]);
  const link = vi.fn(() => Promise.resolve());
  const { container } = await render(<WatchBanner runner={runner()} watch={state} link={link} />);
  expect(container.textContent).toContain('fenix 3 HR: 4 new activities');
  const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Import');
  act(() => {
    button?.click();
  });
  expect(state.importWatch).toHaveBeenCalledExactlyOnceWith(FENIX, link);
});

test('up to date: no Import button', async () => {
  const { container } = await render(
    <WatchBanner
      runner={runner()}
      watch={watch([{ ...FENIX, newFiles: 0, newMonitoringFiles: 0 }])}
      link={vi.fn()}
    />,
  );
  expect(container.textContent).toContain('Up to date');
  expect(buttons(container)).not.toContain('Import');
});

test('access denied shows the "Removable Volumes" message and a Grant access button', async () => {
  const sent: string[] = [];
  mockIPC((cmd) => {
    sent.push(cmd);
    return null;
  });
  const message = 'Allow "Removable Volumes" for Activity Vault in System Settings.';
  const { container } = await render(
    <WatchBanner runner={runner()} watch={watch([], message)} link={vi.fn()} />,
  );
  expect(container.textContent).toContain(message);
  const button = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Grant access',
  );
  expect(button).toBeDefined();
  act(() => {
    button?.click();
  });
  await settle();
  expect(sent).toContain('open_watch_access_settings');
});

test('a link error shows beside the watch, and Import stays to try again', async () => {
  const state = watch([{ ...FENIX, ownerId: null }], null, 'Could not save.');
  const { container } = await render(
    <WatchBanner runner={runner()} watch={state} link={vi.fn()} />,
  );
  expect(container.textContent).toContain('fenix 3 HR: 4 new activities');
  expect(container.textContent).toContain('Could not save.');
  expect(buttons(container)).toContain('Import');
});

test('no watch and no import: nothing shows', async () => {
  const { container } = await render(
    <WatchBanner runner={runner()} watch={watch([])} link={vi.fn()} />,
  );
  expect(container.textContent).toBe('');
});

test('a running import replaces the banner with its progress and Cancel', async () => {
  const busy = runner({ name: 'importing', done: 3, total: 72 });
  const { container } = await render(
    <WatchBanner runner={busy} watch={watch([FENIX])} link={vi.fn()} />,
  );
  expect(container.textContent).toContain('Importing 3 of 72 files');
  expect(container.textContent).not.toContain('new activities');
  const cancel = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
  act(() => {
    cancel?.click();
  });
  expect(busy.cancel).toHaveBeenCalledOnce();
});

test('the summary uses the spec wording; no files found says so', async () => {
  const counts = {
    imported: 72,
    activityFiles: 72,
    activities: 72,
    duplicates: 0,
    notActivity: 0,
    failed: [],
    skippedEntries: 0,
  };
  const done = runner({ name: 'finished', total: 72, cancelled: false, counts });
  const { container } = await render(
    <WatchBanner runner={done} watch={watch([])} link={vi.fn()} />,
  );
  expect(container.textContent).toContain('72 imported');
  const none = runner({ name: 'finished', total: 0, cancelled: false, counts });
  const second = await render(<WatchBanner runner={none} watch={watch([])} link={vi.fn()} />);
  expect(second.container.textContent).toContain('No activity files were found.');
});

test('dismissing Up to date hides the banner until the watch state changes or it mounts again', async () => {
  const { container, unmount } = await render(
    <WatchBanner
      runner={runner()}
      watch={watch([{ ...FENIX, newFiles: 0, newMonitoringFiles: 0 }])}
      link={vi.fn()}
    />,
  );
  expect(container.textContent).toContain('Up to date');
  const closeButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Close banner"]',
  );
  expect(closeButton).not.toBeNull();
  act(() => {
    closeButton?.click();
  });
  await settle();
  expect(container.textContent).not.toContain('Up to date');

  unmount();
  const remounted = await render(
    <WatchBanner runner={runner()} watch={watch([FENIX])} link={vi.fn()} />,
  );
  expect(remounted.container.textContent).toContain('fenix 3 HR: 4 new activities');
});

import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { beforeEach, expect, test } from 'vitest';

import type { UpdateInfo } from '../../../ipc/bindings/UpdateInfo';
import type { UpdateProgress } from '../../../ipc/bindings/UpdateProgress';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { UpdateNotice } from './UpdateNotice';
import { UpdatesProvider } from './UpdatesProvider';
import { UpdatesSection } from './UpdatesSection';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

const INFO: UpdateInfo = { version: '1.3.0', currentVersion: '1.2.0', notes: 'Faster import.' };

/** The part of the wrapper's `Channel` the test uses. */
interface ProgressChannel {
  onmessage: (progress: UpdateProgress) => void;
}

type Failure = { kind: string; message: string };

function mockUpdates(check: UpdateInfo | null | Failure, install?: Failure) {
  const held: { channel?: ProgressChannel } = {};
  mockIPC((cmd, args) => {
    switch (cmd) {
      case 'check_for_update':
        return check && 'kind' in check ? throwValue(check) : check;
      case 'install_update':
        held.channel = (args as { onProgress: ProgressChannel }).onProgress;
        // Without a failure the call stays pending: the real app restarts here.
        return install ? throwValue(install) : new Promise(() => undefined);
      case 'app_info':
        return { version: '1.2.0', executablePath: '/Applications/x' };
      default:
        return throwValue({ kind: 'internal', message: cmd });
    }
  });
  return held;
}

async function show() {
  const { container } = await render(
    <UpdatesProvider>
      <UpdateNotice />
      <UpdatesSection />
    </UpdatesProvider>,
  );
  await settle();
  return container;
}

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((b) => b.textContent === label);
}

function click(container: HTMLElement, label: string) {
  const target = button(container, label);
  if (!target) throw new Error(`no "${label}" button`);
  act(() => {
    target.click();
  });
}

test('a newer version shows its number, notes, "Update and restart" and "Later"', async () => {
  mockUpdates(INFO);
  const container = await show();
  expect(container.textContent).toContain('Update available: version 1.3.0');
  expect(container.textContent).toContain('Faster import.');
  expect(button(container, "What's new")).toBeDefined();
  expect(button(container, 'Update and restart')).toBeDefined();
  expect(button(container, 'Later')).toBeDefined();
});

test('long Markdown notes stay compact in the banner and open cleanly in the What’s new dialog', async () => {
  const longNotes = [
    '## [0.2.0](https://github.com/cmdaltctr/activity-vault/compare/v0.1.0...v0.2.0) (2026-12-07)',
    '',
    '### Added',
    '- Plain-English release notes dialog with clear icons ([abc1234](https://github.com/cmdaltctr/activity-vault/commit/abc1234)).',
    '',
    '### Fixed',
    '- Compact header banner keeps action buttons visible ([def5678](https://github.com/cmdaltctr/activity-vault/commit/def5678)).',
  ].join('\n');
  mockUpdates({ version: '0.2.0', currentVersion: '0.1.0', notes: longNotes });
  const container = await show();

  expect(container.textContent).toContain('Update available: version 0.2.0');
  expect(container.textContent).toContain('1 addition and 1 fix.');
  expect(container.textContent).not.toContain('https://github.com');
  expect(container.textContent).not.toContain('abc1234');

  click(container, "What's new");
  const dialogText = document.body.textContent;
  expect(dialogText).toContain("What's new in version 0.2.0");
  expect(dialogText).toContain('ADDED');
  expect(dialogText).toContain('FIXED');
  expect(dialogText).toContain('Plain-English release notes dialog with clear icons.');
  expect(dialogText).toContain('Compact header banner keeps action buttons visible.');
  expect(dialogText).not.toContain('https://github.com');
});

test('missing release notes hide the "What\'s new" button', async () => {
  mockUpdates({ version: '1.3.0', currentVersion: '1.2.0', notes: null });
  const container = await show();
  expect(container.textContent).toContain('You have version 1.2.0.');
  expect(button(container, "What's new")).toBeUndefined();
});

test('an offline launch check shows no notice and no error', async () => {
  mockUpdates({ kind: 'update_check_failed', message: 'Could not reach the release feed.' });
  const container = await show();
  expect(container.textContent).not.toContain('Update available');
  expect(container.textContent).not.toContain('Could not reach');
});

test('"Later" closes the notice', async () => {
  mockUpdates(INFO);
  const container = await show();
  click(container, 'Later');
  expect(container.textContent).not.toContain('Update available');
});

test('"Update and restart" shows download progress', async () => {
  const held = mockUpdates(INFO);
  const container = await show();
  click(container, 'Update and restart');
  await settle();
  expect(container.textContent).toContain('Installing version 1.3.0');
  act(() => {
    held.channel?.onmessage({ downloaded: 50, total: 200 });
  });
  expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('25');
  expect(button(container, 'Later')).toBeUndefined();
});

test('a failed download shows "Update failed" with "Try again"', async () => {
  mockUpdates(INFO, { kind: 'update_failed', message: 'Update failed. Try again.' });
  const container = await show();
  click(container, 'Update and restart');
  await settle();
  expect(container.textContent).toContain('Update failed. Try again.');
  expect(button(container, 'Try again')).toBeDefined();
});

test('a bad signature shows "Update could not be verified" and no retry', async () => {
  mockUpdates(INFO, { kind: 'update_not_verified', message: 'It was not installed.' });
  const container = await show();
  click(container, 'Update and restart');
  await settle();
  expect(container.textContent).toContain('Update could not be verified');
  expect(button(container, 'Try again')).toBeUndefined();
});

test('an app outside Applications is asked to move first', async () => {
  const message = 'Move it to the Applications folder, open it from there, then update.';
  mockUpdates(INFO, { kind: 'app_not_in_applications', message });
  const container = await show();
  click(container, 'Update and restart');
  await settle();
  expect(container.textContent).toContain('Move Activity Vault to Applications');
  expect(container.textContent).toContain(message);
  expect(button(container, 'Try again')).toBeUndefined();
});

test('Settings shows the version and "You have the latest version" after a check', async () => {
  mockUpdates(null);
  const container = await show();
  expect(container.textContent).toContain('Installed version: 1.2.0');
  click(container, 'Check for updates');
  await settle();
  expect(container.textContent).toContain('You have the latest version (1.2.0).');
});

test('after "Later", Settings does not point to the hidden notice', async () => {
  mockUpdates(INFO);
  const container = await show();
  click(container, 'Later');
  expect(container.textContent).toContain('Version 1.3.0 is available.');
  expect(container.textContent).not.toContain('at the top of the window');
  expect(container.textContent).toContain('Check for updates');
});

test('after a failure with no retry, Settings does not offer "Update and restart"', async () => {
  mockUpdates(INFO, { kind: 'update_not_verified', message: 'It was not installed.' });
  const container = await show();
  click(container, 'Update and restart');
  await settle();
  expect(container.textContent).not.toContain('Use “Update and restart”');
  expect(container.textContent).toContain('Version 1.3.0 could not be installed.');
});

test('while the notice shows, Settings names the button in it', async () => {
  mockUpdates(INFO, { kind: 'update_download_failed', message: 'The download stopped.' });
  const container = await show();
  expect(container.textContent).toContain(
    'Version 1.3.0 is available. Use “Update and restart” at the top of the window.',
  );
  click(container, 'Update and restart');
  await settle();
  expect(container.textContent).toContain(
    'Version 1.3.0 is available. Use “Try again” at the top of the window.',
  );
});

import { readFileSync } from 'node:fs';

import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useState } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { render, settle } from '../../../test/render';
import { SchemaMismatchDialog } from './SchemaMismatchDialog';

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
  watches: [],
};
const SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COUNTS = {
  filesRead: 1,
  activitiesStored: 1,
  monitoringStored: 0,
  jsonStored: 0,
  duplicatesSkipped: 0,
  damaged: 0,
  notActivity: 0,
};
// A synthetic fixture made by scripts/make-fixtures.mjs.
const WALK = Uint8Array.from(readFileSync('fixtures/fit/walk-gps-hr.fit')).buffer;

// jsdom has no modal dialog support, so the native methods Astryx Dialog calls are filled in.
// Each test file runs in its own jsdom, so this does not reach other tests.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

/** Mocks a one-file rebuild. With `isHeld`, the file read waits until `release`. */
function mockRebuild(isHeld: boolean) {
  const sent: string[] = [];
  const gate: { open?: () => void } = {};
  const held = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  mockIPC(async (cmd) => {
    sent.push(cmd);
    switch (cmd) {
      case 'begin_rebuild':
        return { sessionId: SESSION, total: 1, fileKinds: ['fit'] };
      case 'read_rebuild_file':
        if (isHeld) await held;
        return WALK;
      case 'insert_rebuilt_file':
        return 'imported';
      case 'commit_rebuild':
        return COUNTS;
      default:
        return null;
    }
  });
  return {
    sent,
    release: () => {
      gate.open?.();
    },
  };
}

function click(label: string) {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no "${label}" button`);
  act(() => {
    button.click();
  });
}

test('"Rebuild database" rebuilds, then "Open profile" hands the profile to the app', async () => {
  const { sent } = mockRebuild(false);
  const onRebuilt = vi.fn();
  await render(<SchemaMismatchDialog profile={PROFILE} onClose={vi.fn()} onRebuilt={onRebuilt} />);
  click('Rebuild database');
  await settle();
  expect(sent.at(-1)).toBe('commit_rebuild');
  expect(document.body.textContent).toContain('Database rebuilt');
  click('Open profile');
  expect(onRebuilt).toHaveBeenCalledWith(PROFILE);
});

test('closing the dialog mid-run aborts the rebuild and never commits', async () => {
  const { sent, release } = mockRebuild(true);
  const control: { close?: () => void } = {};
  function Host() {
    const [isShown, setShown] = useState(true);
    control.close = () => {
      setShown(false);
    };
    return isShown ? (
      <SchemaMismatchDialog profile={PROFILE} onClose={control.close} onRebuilt={vi.fn()} />
    ) : null;
  }
  await render(<Host />);
  click('Rebuild database');
  await settle();
  act(() => control.close?.());
  release();
  await settle();
  expect(sent).toContain('abort_rebuild');
  expect(sent).not.toContain('commit_rebuild');
});

test('the dialog cannot be closed while the rebuild runs', async () => {
  const { release } = mockRebuild(true);
  const onClose = vi.fn();
  await render(<SchemaMismatchDialog profile={PROFILE} onClose={onClose} onRebuilt={vi.fn()} />);
  click('Rebuild database');
  await settle();
  const close = document.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  if (!close) throw new Error('no close button');
  act(() => {
    close.click();
  });
  expect(onClose).not.toHaveBeenCalled();
  release();
  await settle();
});

test('before a rebuild, the close button closes the dialog', async () => {
  mockRebuild(false);
  const onClose = vi.fn();
  await render(<SchemaMismatchDialog profile={PROFILE} onClose={onClose} onRebuilt={vi.fn()} />);
  const close = document.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  if (!close) throw new Error('no close button');
  act(() => {
    close.click();
  });
  expect(onClose).toHaveBeenCalledOnce();
});

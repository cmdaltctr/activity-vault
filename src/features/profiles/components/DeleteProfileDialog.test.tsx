import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { render, settle } from '../../../test/render';
import { DeleteProfileDialog } from './DeleteProfileDialog';

const PROFILE: Profile = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  name: 'Test',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [],
};

// jsdom has no modal dialog support, so the native methods Astryx Dialog calls are filled in.
// Each test file runs in its own jsdom, so this does not reach other tests.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

/** Types into a React-controlled input the way a browser does: set the value, fire `input`. */
function type(input: HTMLInputElement, text: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    descriptor?.set?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function deleteButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === 'Delete profile',
  );
  if (!button) throw new Error('no "Delete profile" button');
  return button;
}

function confirmInput(): HTMLInputElement {
  const input = document.querySelector('dialog input');
  if (!(input instanceof HTMLInputElement)) throw new Error('no confirmation input');
  return input;
}

async function renderDialog(onDeleted = vi.fn()) {
  const sent: string[] = [];
  mockIPC((cmd) => {
    sent.push(cmd);
    return null;
  });
  await render(
    <DeleteProfileDialog profile={PROFILE} onOpenChange={vi.fn()} onDeleted={onDeleted} />,
  );
  return { sent, onDeleted };
}

test('delete stays disabled until the exact name is typed (spec "Wrong confirmation")', async () => {
  const { sent } = await renderDialog();
  expect(deleteButton().getAttribute('aria-disabled')).toBe('true');

  type(confirmInput(), 'test');
  expect(deleteButton().getAttribute('aria-disabled')).toBe('true');

  // A click on the disabled button deletes nothing.
  act(() => {
    deleteButton().click();
  });
  await settle();
  expect(sent).toEqual([]);

  type(confirmInput(), 'Test');
  expect(deleteButton().getAttribute('aria-disabled')).not.toBe('true');
});

test('the typed name deletes the profile (spec "Confirmed delete")', async () => {
  const { sent, onDeleted } = await renderDialog();
  type(confirmInput(), 'Test');
  act(() => {
    deleteButton().click();
  });
  await settle();
  expect(sent).toEqual(['delete_profile']);
  expect(onDeleted).toHaveBeenCalledWith(null);
});

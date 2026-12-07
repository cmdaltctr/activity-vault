import { act } from 'react';
import { expect, test, vi } from 'vitest';

import { render } from '../../../test/render';
import type { ImportRunner } from '../hooks/use-import-runner';
import { ImportButton } from './ImportButton';

// jsdom has no modal dialog support, so the native methods Astryx Dialog calls are filled in.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

function runner(overrides: Partial<ImportRunner> = {}): ImportRunner {
  return {
    phase: { name: 'idle' },
    isBusy: false,
    start: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    isChooserOpen: false,
    openChooser: vi.fn(),
    closeChooser: vi.fn(),
    ...overrides,
  };
}

function click(label: string) {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no "${label}" button`);
  act(() => {
    button.click();
  });
  return button;
}

test('the header button opens the chooser', async () => {
  const state = runner();
  await render(<ImportButton runner={state} />);
  click('Import folder or zip');
  expect(state.openChooser).toHaveBeenCalledOnce();
});

test.each([
  ['Choose folder', 'folder'],
  ['Choose zip file', 'zip'],
])('"%s" closes the chooser and starts a %s import', async (label, kind) => {
  const state = runner({ isChooserOpen: true });
  await render(<ImportButton runner={state} />);
  click(label);
  expect(state.closeChooser).toHaveBeenCalled();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({ kind });
});

test('the button is disabled while an import runs', async () => {
  await render(<ImportButton runner={runner({ isBusy: true })} />);
  const button = click('Import folder or zip');
  expect(button.getAttribute('aria-disabled')).toBe('true');
});

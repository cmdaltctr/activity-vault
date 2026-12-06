import { act, useState } from 'react';
import { expect, test, vi } from 'vitest';

import { render } from '../../../test/render';
import { PALETTE } from '../lib/profile-rules';
import { ColourField } from './ColourField';

const NAMES = PALETTE.map((key) => key.charAt(0).toUpperCase() + key.slice(1));

/** A parent that owns the value, as the profile dialog does. */
function Harness({ initial, onChange }: { initial: string; onChange: (key: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <ColourField
      value={value}
      onChange={(key) => {
        onChange(key);
        setValue(key);
      }}
    />
  );
}

async function renderField(initial = 'blue') {
  const onChange = vi.fn();
  await render(<Harness initial={initial} onChange={onChange} />);
  return onChange;
}

function swatches(): HTMLButtonElement[] {
  const group = document.querySelector('[role="group"][aria-label="Colour"]');
  if (!group) throw new Error('no group named "Colour"');
  return [...group.querySelectorAll('button')];
}

function swatch(name: string): HTMLButtonElement {
  const found = swatches().find((b) => accessibleName(b) === name);
  if (!found) throw new Error(`no swatch named "${name}"`);
  return found;
}

function accessibleName(button: HTMLButtonElement): string {
  return button.getAttribute('aria-label') ?? button.textContent.trim();
}

function selectedNames(): string[] {
  return swatches()
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map(accessibleName);
}

function tabStops(): string[] {
  return swatches()
    .filter((b) => b.tabIndex === 0)
    .map(accessibleName);
}

function press(key: string): void {
  act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

test('shows each palette colour as a swatch named after the colour', async () => {
  await renderField();
  expect(swatches().map(accessibleName)).toEqual(NAMES);
});

test('names the swatch group by its visible "Colour" label', async () => {
  await renderField();
  const group = document.querySelector('[role="group"]');
  const labelId = group?.getAttribute('aria-labelledby') ?? '';
  expect(labelId).not.toBe('');
  expect(document.getElementById(labelId)?.textContent).toBe('Colour');
});

test('marks only the chosen colour as selected', async () => {
  await renderField('red');
  expect(selectedNames()).toEqual(['Red']);
});

test('clicking a swatch chooses its colour', async () => {
  const onChange = await renderField('blue');
  act(() => {
    swatch('Green').click();
  });
  expect(onChange).toHaveBeenCalledWith('green');
  expect(selectedNames()).toEqual(['Green']);
});

test('clicking the chosen swatch keeps it chosen', async () => {
  const onChange = await renderField('blue');
  act(() => {
    swatch('Blue').click();
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(selectedNames()).toEqual(['Blue']);
});

test('has one Tab stop that the arrow keys move', async () => {
  await renderField();
  expect(tabStops()).toHaveLength(1);
  act(() => {
    swatch('Blue').focus();
  });
  press('ArrowRight');
  expect(document.activeElement).toBe(swatch('Green'));
  expect(tabStops()).toEqual(['Green']);
  press('ArrowLeft');
  press('ArrowLeft');
  expect(document.activeElement).toBe(swatch('Brown'));
});

test('a key press that only moves focus does not change the colour', async () => {
  const onChange = await renderField();
  act(() => {
    swatch('Blue').focus();
  });
  press('ArrowRight');
  expect(onChange).not.toHaveBeenCalled();
  expect(selectedNames()).toEqual(['Blue']);
});

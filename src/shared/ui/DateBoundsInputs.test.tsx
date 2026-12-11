import { act, useState } from 'react';
import { expect, test } from 'vitest';

import { render } from '../../test/render';
import { NO_DATE_BOUNDS, type DateBounds } from '../lib/date-bounds';
import { DateBoundsInputs } from './DateBoundsInputs';

let latest: DateBounds = NO_DATE_BOUNDS;

function Harness({ initial }: { initial: DateBounds }) {
  const [value, setValue] = useState(initial);
  return (
    <DateBoundsInputs
      value={value}
      onChange={(next) => {
        latest = next;
        setValue(next);
      }}
    />
  );
}

function inputs(container: HTMLElement): HTMLInputElement[] {
  return [...container.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')];
}

/** Types `text` into `input` the way React sees it, then presses Enter to commit. */
function typeAndCommit(input: HTMLInputElement, text: string) {
  act(() => {
    input.focus();
    // Calls the prototype's `value` setter on the input, so React's change tracking sees it.
    Reflect.set(HTMLInputElement.prototype, 'value', text, input);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

test('both inputs show the DD/MM/YY hint', async () => {
  const { container } = await render(<Harness initial={NO_DATE_BOUNDS} />);
  expect(inputs(container).map((input) => input.placeholder)).toEqual(['DD/MM/YY', 'DD/MM/YY']);
});

test('a typed date reads day first, with a two-digit or four-digit year', async () => {
  latest = NO_DATE_BOUNDS;
  const { container } = await render(<Harness initial={NO_DATE_BOUNDS} />);
  const [start, end] = inputs(container);
  if (start === undefined || end === undefined) throw new Error('missing inputs');
  typeAndCommit(start, '03/02/26');
  expect(latest).toEqual({ start: '2026-02-03', end: null });
  typeAndCommit(end, '11/12/2026');
  expect(latest).toEqual({ start: '2026-02-03', end: '2026-12-11' });
});

test('a picked date is shown as DD/MM/YY', async () => {
  const { container } = await render(
    <Harness initial={{ start: '2026-02-03', end: '2026-12-11' }} />,
  );
  expect(inputs(container).map((input) => input.value)).toEqual(['03/02/26', '11/12/26']);
});

test('an open calendar moves to a date typed with a two-digit year and Enter', async () => {
  const { container } = await render(<Harness initial={{ start: '2026-12-11', end: null }} />);
  const [start] = inputs(container);
  if (start === undefined) throw new Error('missing input');
  act(() => {
    start.focus();
    start.click();
  });
  expect(document.body.textContent).toContain('December 2026');
  typeAndCommit(start, '02/05/25');
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(latest.start).toBe('2025-05-02');
  expect(start.getAttribute('aria-expanded')).toBe('true');
  expect(document.body.textContent).toContain('May 2025');
  expect(document.body.textContent).not.toContain('December 2026');
});

import { act } from 'react';
import { expect, test } from 'vitest';

import { render, settle } from '../../test/render';
import { InfoPopover } from './InfoPopover';

test('opens the help card when the "i" button is pressed', async () => {
  await render(<InfoPopover label="About the load tunnel" content="Weekly load help" />);
  const button = document.querySelector<HTMLButtonElement>(
    'button[aria-label="About the load tunnel"]',
  );
  expect(button).not.toBeNull();
  expect(button?.getAttribute('aria-expanded')).toBe('false');
  act(() => {
    button?.click();
  });
  await settle();
  expect(button?.getAttribute('aria-expanded')).toBe('true');
  expect(document.body.textContent).toContain('Weekly load help');
});

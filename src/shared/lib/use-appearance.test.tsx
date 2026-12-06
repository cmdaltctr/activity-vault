import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { render } from '../../test/render';
import { useAppearance } from './use-appearance';

// jsdom has no matchMedia, so a fake media query stands in for macOS appearance.
let dark = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  dark = false;
  listeners.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return dark;
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Probe() {
  return <output>{useAppearance()}</output>;
}

test('follows a live switch between light and dark (spec appearance)', async () => {
  const { container } = await render(<Probe />);
  expect(container.textContent).toBe('light');

  dark = true;
  act(() => {
    for (const listener of listeners) listener();
  });
  expect(container.textContent).toBe('dark');
});

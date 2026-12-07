import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { render } from '../../test/render';
import {
  setMapStyle,
  setThemeMode,
  useAppearance,
  useMapStyle,
  useResolvedMapStyle,
  useThemeMode,
} from './use-appearance';

// jsdom has no matchMedia, so a fake media query stands in for macOS appearance.
let dark = false;
const listeners = new Set<() => void>();

beforeEach(() => {
  dark = false;
  listeners.clear();
  window.localStorage.clear();
  setThemeMode('system');
  setMapStyle('auto');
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
  act(() => {
    setThemeMode('system');
    setMapStyle('auto');
  });
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

function Probe() {
  const [themeMode] = useThemeMode();
  const [mapStyle] = useMapStyle();
  return <output>{`${useAppearance()}|${themeMode}|${mapStyle}|${useResolvedMapStyle()}`}</output>;
}

test('follows a live switch between light and dark in system mode (spec appearance)', async () => {
  const { container, unmount } = await render(<Probe />);
  expect(container.textContent).toBe('light|system|auto|light');

  dark = true;
  act(() => {
    for (const listener of listeners) listener();
  });
  expect(container.textContent).toBe('dark|system|auto|dark');
  unmount();
});

test('global theme mode overrides system appearance and persists', async () => {
  const { container, unmount } = await render(<Probe />);
  act(() => {
    setThemeMode('dark');
  });
  expect(container.textContent).toBe('dark|dark|auto|dark');
  expect(window.localStorage.getItem('activity-vault:theme-mode')).toBe('dark');

  dark = true;
  act(() => {
    setThemeMode('light');
  });
  expect(container.textContent).toBe('light|light|auto|light');

  act(() => {
    setThemeMode('system');
  });
  expect(container.textContent).toBe('dark|system|auto|dark');
  unmount();
});

test('map style follows app appearance on auto and overrides cleanly', async () => {
  const { container, unmount } = await render(<Probe />);
  act(() => {
    setThemeMode('dark');
    setMapStyle('light');
  });
  expect(container.textContent).toBe('dark|dark|light|light');
  expect(window.localStorage.getItem('activity-vault:map-style')).toBe('light');

  act(() => {
    setMapStyle('dark');
    setThemeMode('light');
  });
  expect(container.textContent).toBe('light|light|dark|dark');
  unmount();
});

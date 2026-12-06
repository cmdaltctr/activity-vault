// The current macOS appearance as React state (spec appearance, design D9). Map styles and
// chart colours depend on it, so they redraw when macOS switches between light and dark.
import { useSyncExternalStore } from 'react';

import { onAppearanceChange } from './tokens';

export type Appearance = 'light' | 'dark';

function current(): Appearance {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** `'light'` or `'dark'`, updated live. Component tests must stub `matchMedia`. */
export function useAppearance(): Appearance {
  return useSyncExternalStore(onAppearanceChange, current);
}

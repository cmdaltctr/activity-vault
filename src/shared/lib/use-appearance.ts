// Global app appearance and map style preferences (spec appearance, design D9).
// Settings and the activity route control share one persistent store so toggling light,
// dark or system updates the root Theme, map styles and uPlot canvases together.
import { useSyncExternalStore } from 'react';

import { onAppearanceChange } from './tokens';

export type Appearance = 'light' | 'dark';
export type ThemeMode = 'system' | Appearance;
export type MapStylePreference = 'auto' | Appearance;

const THEME_KEY = 'activity-vault:theme-mode';
const MAP_KEY = 'activity-vault:map-style';
const storeListeners = new Set<() => void>();

function readStored<T extends string>(key: string, valid: readonly T[], fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw !== null && (valid as readonly string[]).includes(raw) ? (raw as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

let currentThemeMode: ThemeMode = readStored(THEME_KEY, ['system', 'light', 'dark'], 'system');
let currentMapStyle: MapStylePreference = readStored(MAP_KEY, ['auto', 'light', 'dark'], 'auto');

function notifyStore(): void {
  for (const listener of storeListeners) listener();
}

function subscribeStore(callback: () => void): () => void {
  storeListeners.add(callback);
  return () => {
    storeListeners.delete(callback);
  };
}

function subscribeAppearance(callback: () => void): () => void {
  const stopSystem = onAppearanceChange(callback);
  const stopStore = subscribeStore(callback);
  return () => {
    stopSystem();
    stopStore();
  };
}

function systemAppearance(): Appearance {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function resolvedAppearance(): Appearance {
  return currentThemeMode === 'system' ? systemAppearance() : currentThemeMode;
}

/** Updates the global theme mode (`'system' | 'light' | 'dark'`) and persists it. */
export function setThemeMode(mode: ThemeMode): void {
  if (currentThemeMode === mode) return;
  currentThemeMode = mode;
  writeStored(THEME_KEY, mode);
  notifyStore();
}

/** Updates the map base-style preference (`'auto' | 'light' | 'dark'`) and persists it. */
export function setMapStyle(style: MapStylePreference): void {
  if (currentMapStyle === style) return;
  currentMapStyle = style;
  writeStored(MAP_KEY, style);
  notifyStore();
}

/** Current global theme mode and its setter. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const mode = useSyncExternalStore(subscribeStore, () => currentThemeMode);
  return [mode, setThemeMode];
}

/** Current map style preference and its setter. */
export function useMapStyle(): [MapStylePreference, (style: MapStylePreference) => void] {
  const style = useSyncExternalStore(subscribeStore, () => currentMapStyle);
  return [style, setMapStyle];
}

/** Resolved `'light'` or `'dark'` app appearance, updated live. */
export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribeAppearance, resolvedAppearance);
}

/** Resolved `'light'` or `'dark'` base map style, following the app when `'auto'`. */
export function useResolvedMapStyle(): Appearance {
  const app = useAppearance();
  const [pref] = useMapStyle();
  return pref === 'auto' ? app : pref;
}

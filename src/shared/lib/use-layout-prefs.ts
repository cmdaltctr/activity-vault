// Persistent layout preferences for the sidebar drawer and activity detail view.
// Follows the same external-store pattern as `use-appearance.ts` with a safe in-memory
// fallback when `localStorage` is unavailable.
import { useSyncExternalStore } from 'react';

export type ActivityLayout = 'stacked' | 'side-by-side';

const SIDEBAR_KEY = 'av.sidebarCollapsed';
const ACTIVITY_LAYOUT_KEY = 'av.activityLayout';

const listeners = new Set<() => void>();

let fallbackSidebarCollapsed = false;
let sidebarStorageFailed = false;
let fallbackActivityLayout: ActivityLayout = 'stacked';
let layoutStorageFailed = false;

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

function readSidebarSnapshot(): boolean {
  if (sidebarStorageFailed) return fallbackSidebarCollapsed;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return false;
  } catch {
    return fallbackSidebarCollapsed;
  }
}

function writeSidebarCollapsed(collapsed: boolean): void {
  fallbackSidebarCollapsed = collapsed;
  try {
    window.localStorage.setItem(SIDEBAR_KEY, String(collapsed));
    sidebarStorageFailed = false;
  } catch {
    sidebarStorageFailed = true;
  }
  notify();
}

function readActivityLayoutSnapshot(): ActivityLayout {
  if (layoutStorageFailed) return fallbackActivityLayout;
  try {
    const raw = window.localStorage.getItem(ACTIVITY_LAYOUT_KEY);
    return raw === 'side-by-side' ? 'side-by-side' : 'stacked';
  } catch {
    return fallbackActivityLayout;
  }
}

function writeActivityLayout(layout: ActivityLayout): void {
  fallbackActivityLayout = layout;
  try {
    window.localStorage.setItem(ACTIVITY_LAYOUT_KEY, layout);
    layoutStorageFailed = false;
  } catch {
    layoutStorageFailed = true;
  }
  notify();
}

/** Whether the main sidebar is collapsed to icon-only mode, persisted to localStorage. */
export function useSidebarCollapsed(): [boolean, (collapsed: boolean) => void] {
  const collapsed = useSyncExternalStore(subscribe, readSidebarSnapshot);
  return [collapsed, writeSidebarCollapsed];
}

/** Activity detail route/chart layout preference (`'stacked' | 'side-by-side'`). */
export function useActivityLayout(): [ActivityLayout, (layout: ActivityLayout) => void] {
  const layout = useSyncExternalStore(subscribe, readActivityLayoutSnapshot);
  return [layout, writeActivityLayout];
}

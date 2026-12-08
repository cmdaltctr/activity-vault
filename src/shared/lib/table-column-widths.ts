// Persistent per-table column width overrides stored in localStorage.
// Follows the useSyncExternalStore + in-memory fallback pattern used across shared hooks.
import { useCallback, useSyncExternalStore } from 'react';

export const DEFAULT_MIN_COLUMN_WIDTH = 64;
export const DEFAULT_MAX_COLUMN_WIDTH = 640;

const STORAGE_PREFIX = 'av.tableColumnWidths.';
const EMPTY_WIDTHS: Readonly<Record<string, number>> = Object.freeze({});

interface CacheEntry {
  raw: string | null;
  widths: Readonly<Record<string, number>>;
}

const widthListeners = new Set<() => void>();
const snapshotCache = new Map<string, CacheEntry>();
const fallbackStore = new Map<string, Readonly<Record<string, number>>>();
const failedTables = new Set<string>();

function subscribeWidths(listener: () => void): () => void {
  widthListeners.add(listener);
  return () => {
    widthListeners.delete(listener);
  };
}

/** Storage key for one table's saved column widths. */
export function storageKeyForTable(tableId: string): string {
  return `${STORAGE_PREFIX}${tableId}`;
}

/** Rounds a column width to whole pixels and clamps it within `[minWidth, maxWidth]`. */
export function clampColumnWidth(width: number, minWidth: number, maxWidth: number): number {
  if (!Number.isFinite(width)) return Math.round(minWidth);
  return Math.round(Math.min(maxWidth, Math.max(minWidth, width)));
}

function parseJsonRecord(raw: string | null): Record<string, unknown> | null {
  if (raw === null || raw === '') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isValidWidth(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function parseWidths(raw: string | null): Readonly<Record<string, number>> {
  const record = parseJsonRecord(raw);
  if (record === null) return EMPTY_WIDTHS;
  const clean: Record<string, number> = {};
  for (const [key, value] of Object.entries(record)) {
    if (isValidWidth(value)) clean[key] = Math.round(value);
  }
  return Object.keys(clean).length > 0 ? Object.freeze(clean) : EMPTY_WIDTHS;
}

function readSnapshot(tableId: string): Readonly<Record<string, number>> {
  if (failedTables.has(tableId)) {
    return fallbackStore.get(tableId) ?? EMPTY_WIDTHS;
  }
  try {
    const raw = window.localStorage.getItem(storageKeyForTable(tableId));
    const cached = snapshotCache.get(tableId);
    if (cached !== undefined && cached.raw === raw) return cached.widths;
    const widths = parseWidths(raw);
    snapshotCache.set(tableId, { raw, widths });
    return widths;
  } catch {
    return fallbackStore.get(tableId) ?? EMPTY_WIDTHS;
  }
}

function writeSnapshot(tableId: string, next: Readonly<Record<string, number>>): void {
  const isEmpty = Object.keys(next).length === 0;
  const frozen = isEmpty ? EMPTY_WIDTHS : Object.freeze({ ...next });
  fallbackStore.set(tableId, frozen);
  const key = storageKeyForTable(tableId);
  try {
    if (isEmpty) {
      window.localStorage.removeItem(key);
      snapshotCache.set(tableId, { raw: null, widths: EMPTY_WIDTHS });
    } else {
      const raw = JSON.stringify(frozen);
      window.localStorage.setItem(key, raw);
      snapshotCache.set(tableId, { raw, widths: frozen });
    }
    failedTables.delete(tableId);
  } catch {
    failedTables.add(tableId);
  }
  widthListeners.forEach((listener) => {
    listener();
  });
}

/** Saves one resized column width (rounded pixels) for `tableId`. */
export function setTableColumnWidth(tableId: string, columnKey: string, width: number): void {
  if (!Number.isFinite(width) || width <= 0) return;
  const rounded = Math.round(width);
  const current = readSnapshot(tableId);
  if (current[columnKey] === rounded) return;
  writeSnapshot(tableId, { ...current, [columnKey]: rounded });
}

/** Clears one column's saved override so it returns to its relaxed default width. */
export function resetTableColumnWidth(tableId: string, columnKey: string): void {
  const current = readSnapshot(tableId);
  if (!(columnKey in current)) return;
  const next: Record<string, number> = {};
  for (const [key, value] of Object.entries(current)) {
    if (key !== columnKey) next[key] = value;
  }
  writeSnapshot(tableId, next);
}

/** Subscribes to persisted column width overrides for a given table. */
export function useTableColumnWidths(tableId: string): Readonly<Record<string, number>> {
  const getSnapshot = useCallback(() => readSnapshot(tableId), [tableId]);
  return useSyncExternalStore(subscribeWidths, getSnapshot);
}

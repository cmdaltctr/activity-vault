// Module-level store for the single active offline map pack download so progress, notices
// and the Cancel button survive navigating away from Settings or closing the Activity dialog
// (s-review HIGH finding, spec offline-maps "Cancel or recover cleanly").
import { useSyncExternalStore } from 'react';

import type { MapDownloadProgress } from '../../../ipc/bindings/MapDownloadProgress';
import type { MapPack } from '../../../ipc/bindings/MapPack';
import { IpcError } from '../../../ipc/invoke';
import {
  cancelMapDownload,
  downloadMapPack,
  type DownloadMapPackInput,
  mapDownloadActive,
} from '../../../ipc/maps';

interface MapDownloadNotice {
  status: 'success' | 'info';
  text: string;
}

interface MapDownloadSnapshot {
  downloadingName: string | null;
  progress: MapDownloadProgress | null;
  error: string | null;
  notice: MapDownloadNotice | null;
}

const INITIAL: MapDownloadSnapshot = {
  downloadingName: null,
  progress: null,
  error: null,
  notice: null,
};

let snapshot: MapDownloadSnapshot = INITIAL;
const listeners = new Set<() => void>();

function update(patch: Partial<MapDownloadSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): MapDownloadSnapshot {
  return snapshot;
}

/** Subscribes a React component to the shared offline map download state. */
export function useMapDownloadStore(): MapDownloadSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Starts a bounded offline map download and streams progress into the shared store. */
export async function runSharedMapDownload(
  input: DownloadMapPackInput,
  onSaved: (pack: MapPack) => Promise<void> | void,
): Promise<MapPack | null> {
  if (snapshot.downloadingName !== null) return null;
  update({ downloadingName: input.name, progress: null, error: null, notice: null });
  try {
    const saved = await downloadMapPack(input, (progress) => {
      update({ progress });
    });
    await onSaved(saved);
    update({
      downloadingName: null,
      progress: null,
      notice: { status: 'success', text: `Saved ${saved.name} for offline viewing.` },
    });
    return saved;
  } catch (err: unknown) {
    if (err instanceof IpcError && err.kind === 'cancelled') {
      update({
        downloadingName: null,
        progress: null,
        notice: { status: 'info', text: 'Download cancelled.' },
      });
    } else {
      const message = err instanceof Error ? err.message : 'Could not download this offline map.';
      update({ downloadingName: null, progress: null, error: message });
    }
    return null;
  }
}

/** Signals the Rust backend to cancel the active offline map download. */
export async function cancelSharedMapDownload(): Promise<void> {
  try {
    await cancelMapDownload();
  } catch {
    // Ignore cancel errors if the download already ended.
  }
}

/** Checks Rust on mount to recover a Cancel control if a download is already active. */
export async function syncSharedMapDownload(): Promise<void> {
  if (getSnapshot().downloadingName !== null) return;
  try {
    const active = await mapDownloadActive();
    if (active && getSnapshot().downloadingName === null) {
      update({ downloadingName: 'offline map', progress: null });
    }
  } catch {
    // Ignore status errors when offline or uninitialised.
  }
}

/** Dismisses the current success or cancellation notice. */
export function dismissMapDownloadNotice(): void {
  update({ notice: null });
}

/** Dismisses the current download error banner. */
export function dismissMapDownloadError(): void {
  update({ error: null });
}

/** Resets store state between tests. */
export function resetMapDownloadStore(): void {
  snapshot = INITIAL;
  for (const listener of listeners) listener();
}

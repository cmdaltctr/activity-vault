/**
 * Typed wrapper for the watch poll (task 5.6). Rust: `src-tauri/src/commands/watch.rs`.
 * Rejects with an `IpcError`.
 */
import type { WatchStatus } from './bindings/WatchStatus';
import { invokeTyped } from './invoke';

/**
 * The mounted watches, each with its owner and the open profile's new-file count. Call it
 * every 3 seconds while a profile is open. Rejects with kind `volume_access_denied` when
 * macOS refuses access, and `invalid_input` when no profile is open.
 */
export function detectWatches(): Promise<WatchStatus[]> {
  return invokeTyped('detect_watches');
}

/**
 * Opens macOS System Settings at Privacy & Security > Files & Folders so the owner can
 * allow Removable Volumes for Activity Vault. Rejects with kind `io` on launch failure.
 */
export async function openWatchAccessSettings(): Promise<void> {
  await invokeTyped<null>('open_watch_access_settings');
}

/**
 * Safely ejects the mounted Garmin watch volume with `unitId` via macOS `diskutil eject`.
 * Rejects with `invalid_input` if a watch job is running, `not_found` if unplugged, or `io`.
 */
export async function ejectWatch(unitId: number): Promise<void> {
  await invokeTyped<null>('eject_watch', { unitId });
}

/** Opens the public Activity Vault GitHub repository in the default browser. */
export async function openRepositoryUrl(): Promise<void> {
  await invokeTyped<null>('open_repository_url');
}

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

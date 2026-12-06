/**
 * Typed wrappers for the update commands (task 11.1, design D12).
 * Rust: `src-tauri/src/commands/updates.rs`. Every call rejects with an `IpcError`.
 */
import { Channel } from '@tauri-apps/api/core';

import type { UpdateInfo } from './bindings/UpdateInfo';
import type { UpdateProgress } from './bindings/UpdateProgress';
import { invokeTyped } from './invoke';

/**
 * Checks the release feed. Resolves to the newer version, or `null` when this is the latest.
 * Rejects with kind `update_check_failed` when offline; the launch check ignores that.
 */
export function checkForUpdate(): Promise<UpdateInfo | null> {
  return invokeTyped('check_for_update');
}

/**
 * "Update and restart": downloads, verifies and installs the checked update, then restarts
 * the app once no import or rebuild runs. `onProgress` gets download progress. Rejects with
 * kind `app_not_in_applications`, `update_failed` ("Try again"), `update_not_verified`, or
 * `invalid_input` when no update was checked.
 */
export function installUpdate(onProgress: (progress: UpdateProgress) => void): Promise<null> {
  return invokeTyped('install_update', { onProgress: new Channel(onProgress) });
}

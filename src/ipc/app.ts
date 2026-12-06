/**
 * Typed wrapper for the app info command (tasks 10.4, 11.1).
 * Rust: `src-tauri/src/commands/updates.rs`. Rejects with an `IpcError`.
 */
import type { AppInfo } from './bindings/AppInfo';
import { invokeTyped } from './invoke';

/** The installed version (Settings) and the executable path (the `claude mcp add` command). */
export function appInfo(): Promise<AppInfo> {
  return invokeTyped('app_info');
}

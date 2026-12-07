/**
 * Typed wrappers for privacy-safe diagnostic logs (ADR-015).
 * Rust: `src-tauri/src/commands/logs.rs`.
 */
import type { AppLogsResponse } from './bindings/AppLogsResponse';
import type { LogLevel } from './bindings/LogLevel';
import { invokeTyped } from './invoke';

/** Reads recent diagnostic log entries, filtered by optional `level`, `target` and `limit`. */
export function getAppLogs(
  level?: LogLevel | null,
  target?: string | null,
  limit?: number | null,
): Promise<AppLogsResponse> {
  return invokeTyped('get_app_logs', {
    level: level ?? null,
    target: target ?? null,
    limit: limit ?? null,
  });
}

/** Clears all entries from the local diagnostic log file. */
export function clearAppLogs(): Promise<void> {
  return invokeTyped('clear_app_logs');
}

/**
 * Typed wrappers for automatic-by-default iCloud Drive archive and watch-backup sync (ADR-016).
 * Rust: `src-tauri/src/commands/icloud.rs`.
 */
import type { IcloudSyncOutcome } from './bindings/IcloudSyncOutcome';
import type { IcloudSyncStatus } from './bindings/IcloudSyncStatus';
import { invokeTyped } from './invoke';

/** Checks whether iCloud Drive is available, its sync settings, and remote backup counts. */
export function icloudSyncStatus(): Promise<IcloudSyncStatus> {
  return invokeTyped('icloud_sync_status');
}

/** Saves per-Mac `enabled` and `autoSync` settings and triggers a background sync if both are on. */
export function setIcloudSyncSettings(
  enabled: boolean,
  autoSync: boolean,
): Promise<IcloudSyncStatus> {
  return invokeTyped('set_icloud_sync_settings', { enabled, autoSync });
}

/** Syncs profiles, SHA-256 archives, and verified snapshots with iCloud Drive. */
export function syncIcloudBackup(): Promise<IcloudSyncOutcome> {
  return invokeTyped('sync_icloud_backup');
}

/** Opens `iCloud Drive / Activity Vault` (or `iCloud Drive`) in Finder. */
export async function openIcloudBackupFolder(): Promise<void> {
  await invokeTyped<null>('open_icloud_backup_folder');
}

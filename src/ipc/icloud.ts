/**
 * Typed wrappers for opt-in iCloud Drive archive and watch-backup sync (ADR-012).
 * Rust: `src-tauri/src/commands/icloud.rs`.
 */
import type { IcloudSyncOutcome } from './bindings/IcloudSyncOutcome';
import type { IcloudSyncStatus } from './bindings/IcloudSyncStatus';
import { invokeTyped } from './invoke';

/** Checks whether iCloud Drive is available and summarises the remote backup folder. */
export function icloudSyncStatus(): Promise<IcloudSyncStatus> {
  return invokeTyped('icloud_sync_status');
}

/** Syncs profiles, SHA-256 archives, and verified snapshots with iCloud Drive. */
export function syncIcloudBackup(): Promise<IcloudSyncOutcome> {
  return invokeTyped('sync_icloud_backup');
}

/** Opens `iCloud Drive / Activity Vault` (or `iCloud Drive`) in Finder. */
export async function openIcloudBackupFolder(): Promise<void> {
  await invokeTyped<null>('open_icloud_backup_folder');
}

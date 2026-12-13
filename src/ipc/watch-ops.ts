/**
 * Typed wrappers for watch snapshot backups, restore, and course/workout transfers.
 * Rust: `src-tauri/src/commands/watch_ops.rs`.
 */
import { Channel } from '@tauri-apps/api/core';

import type { ActivityRestoreOutcome } from './bindings/ActivityRestoreOutcome';
import type { Profile } from './bindings/Profile';
import type { RestoreGroup } from './bindings/RestoreGroup';
import type { RestoreOutcome } from './bindings/RestoreOutcome';
import type { RestorePlan } from './bindings/RestorePlan';
import type { SnapshotExportOutcome } from './bindings/SnapshotExportOutcome';
import type { SnapshotSummary } from './bindings/SnapshotSummary';
import type { SnapshotVerification } from './bindings/SnapshotVerification';
import type { WatchProgress } from './bindings/WatchProgress';
import type { WriteOutcome } from './bindings/WriteOutcome';
import { invokeTyped } from './invoke';

const ignoreProgress = (): void => undefined;

/** Lists snapshots for `unitId` under the open profile, newest first. */
export function listWatchSnapshots(unitId: number): Promise<SnapshotSummary[]> {
  return invokeTyped('list_watch_snapshots', { unitId });
}

/** Takes a verified full snapshot of mounted watch `unitId`, streaming progress. */
export function takeWatchSnapshot(
  unitId: number,
  onProgress?: (progress: WatchProgress) => void,
): Promise<SnapshotSummary> {
  return invokeTyped('take_watch_snapshot', {
    unitId,
    onProgress: new Channel(onProgress ?? ignoreProgress),
  });
}

/** Re-verifies every file of `snapshotId` against its `SHA256SUMS` manifest. */
export function verifyWatchSnapshot(
  unitId: number,
  snapshotId: string,
): Promise<SnapshotVerification> {
  return invokeTyped('verify_watch_snapshot', { unitId, snapshotId });
}

/** Opens a save dialog and exports `snapshotId` as a `.zip` file (`null` when cancelled). */
export function exportWatchSnapshot(
  unitId: number,
  snapshotId: string,
): Promise<SnapshotExportOutcome | null> {
  return invokeTyped('export_watch_snapshot', { unitId, snapshotId });
}

/** Moves saved watch snapshot `snapshotId` for `unitId` to the macOS Bin. */
export function deleteWatchSnapshot(unitId: number, snapshotId: string): Promise<void> {
  return invokeTyped('delete_watch_snapshot', { unitId, snapshotId });
}

/** Enables or disables automatic daily snapshots on watch mount. */
export function setWatchAutoBackup(id: string, unitId: number, enabled: boolean): Promise<Profile> {
  return invokeTyped('set_watch_auto_backup', { id, unitId, enabled });
}

/** Previews which files will be copied into `GARMIN/NEWFILES` during restore. */
export function planWatchRestore(
  unitId: number,
  snapshotId: string,
  groups: RestoreGroup[],
): Promise<RestorePlan> {
  return invokeTyped('plan_watch_restore', { unitId, snapshotId, groups });
}

/** Copies selected snapshot groups into `GARMIN/NEWFILES`, streaming progress. */
export function restoreWatchSnapshot(
  unitId: number,
  snapshotId: string,
  groups: RestoreGroup[],
  onProgress?: (progress: WatchProgress) => void,
): Promise<RestoreOutcome> {
  return invokeTyped('restore_watch_snapshot', {
    unitId,
    snapshotId,
    groups,
    onProgress: new Channel(onProgress ?? ignoreProgress),
  });
}

/** Copies selected archived activity `.FIT` files into `GARMIN/NEWFILES` (experimental). */
export function restoreWatchActivities(
  unitId: number,
  activityIds: number[],
  onProgress?: (progress: WatchProgress) => void,
): Promise<ActivityRestoreOutcome> {
  return invokeTyped('restore_watch_activities', {
    unitId,
    activityIds,
    onProgress: new Channel(onProgress ?? ignoreProgress),
  });
}

/** Writes an encoded course `.FIT` file into `GARMIN/NEWFILES`. */
export function sendCourseToWatch(
  unitId: number,
  name: string,
  bytes: Uint8Array,
): Promise<WriteOutcome> {
  return invokeTyped('send_course_to_watch', { unitId, name, bytes: Array.from(bytes) });
}

/** Writes an encoded workout `.FIT` file into `GARMIN/NEWFILES`. */
export function sendWorkoutToWatch(
  unitId: number,
  name: string,
  bytes: Uint8Array,
): Promise<WriteOutcome> {
  return invokeTyped('send_workout_to_watch', { unitId, name, bytes: Array.from(bytes) });
}

/** One encoded `.FIT` file in a workout-and-course send. */
interface FitFileInput {
  name: string;
  bytes: Uint8Array;
}

/**
 * Writes a workout `.FIT` file and its linked route's course `.FIT` file into `GARMIN/NEWFILES`
 * in one batch, so both fit or neither is written (ADR-025).
 */
export function sendWorkoutWithCourseToWatch(
  unitId: number,
  workout: FitFileInput,
  course: FitFileInput,
): Promise<WriteOutcome> {
  return invokeTyped('send_workout_with_course_to_watch', {
    unitId,
    workout: { name: workout.name, bytes: Array.from(workout.bytes) },
    course: { name: course.name, bytes: Array.from(course.bytes) },
  });
}

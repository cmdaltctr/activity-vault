// Maps Rust WatchProgress updates to Astryx ProgressBar label, percentage, and mode.
import type { WatchProgress } from '../../../ipc/bindings/WatchProgress';

interface ProgressView {
  label: string;
  value: number;
  isIndeterminate: boolean;
}

function ratio(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(1, done / total));
}

/** Formats backup progress as a monotonic 0..100 percentage across scan, copy, verify and save. */
export function formatBackupProgress(progress: WatchProgress | null): ProgressView {
  if (progress === null || progress.phase === 'scanning') {
    return { label: 'Scanning watch files...', value: 0, isIndeterminate: true };
  }
  if (progress.phase === 'copying') {
    const value = Math.round(ratio(progress.done, progress.total) * 75);
    return {
      label: `Copying watch files (${String(progress.done)} / ${String(progress.total)})`,
      value,
      isIndeterminate: progress.total === 0,
    };
  }
  if (progress.phase === 'verifying') {
    const value = 75 + Math.round(ratio(progress.done, progress.total) * 23);
    return {
      label: `Verifying checksums (${String(progress.done)} / ${String(progress.total)})`,
      value,
      isIndeterminate: progress.total === 0,
    };
  }
  return { label: 'Saving snapshot...', value: 99, isIndeterminate: false };
}

/** Formats restore progress for system settings or archived activity copies to GARMIN/NEWFILES. */
export function formatRestoreProgress(progress: WatchProgress | null): ProgressView {
  if (progress === null || progress.phase === 'verifying') {
    return { label: 'Verifying snapshot checksums...', value: 0, isIndeterminate: true };
  }
  if (progress.phase === 'scanning') {
    return { label: 'Checking watch files...', value: 0, isIndeterminate: true };
  }
  if (progress.phase === 'writing') {
    const value = Math.round(ratio(progress.done, progress.total) * 100);
    return {
      label: `Copying to GARMIN/NEWFILES (${String(progress.done)} / ${String(progress.total)})`,
      value,
      isIndeterminate: progress.total === 0,
    };
  }
  return { label: 'Restoring to watch...', value: 0, isIndeterminate: true };
}

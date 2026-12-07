// Pure formatting helpers and restore group metadata for watch backups.
import type { RestoreGroup } from '../../../ipc/bindings/RestoreGroup';

interface RestoreGroupOption {
  value: RestoreGroup;
  label: string;
  description: string;
}

/**
 * Restore groups offered to the user. Sports stays unticked by default because
 * Garmin sport profiles store device-specific menus.
 */
export const RESTORE_GROUP_OPTIONS: RestoreGroupOption[] = [
  {
    value: 'settings',
    label: 'Watch settings',
    description: 'User profile, sensors and unit preferences.',
  },
  {
    value: 'locations',
    label: 'Saved locations',
    description: 'Waypoints saved on the watch.',
  },
  {
    value: 'records',
    label: 'Personal records',
    description: 'Fastest distances and longest efforts.',
  },
  {
    value: 'totals',
    label: 'Totals',
    description: 'Cumulative distance and time on the watch.',
  },
  {
    value: 'sports',
    label: 'Sport profiles (caution)',
    description:
      'Garmin sport profiles hold device-specific menus. Tick only if you want your old activity screens back.',
  },
];

export const DEFAULT_RESTORE_GROUPS: RestoreGroup[] = [
  'settings',
  'locations',
  'records',
  'totals',
];

/** Formats an ASCII backup stamp such as `2026-12-06T105045` for display. */
export function formatSnapshotDate(stamp: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})(-\d+)?$/.exec(stamp);
  if (match === null) return stamp;
  const [, date, hh, mm, ss, suffix] = match;
  return `${date ?? ''} ${hh ?? ''}:${mm ?? ''}:${ss ?? ''} UTC${suffix ?? ''}`;
}

/** Formats byte counts into readable B, KB or MB labels. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

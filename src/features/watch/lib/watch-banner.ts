// What the watch banner shows for each mounted watch (spec activity-import, "Detect a
// plugged-in watch"): "fenix 3 HR: 4 new activities" with an Import button, or "Up to date".
// New monitoring files are counted apart as "daily tracking files".
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';

export interface BannerItem {
  watch: WatchStatus;
  text: string;
  /** False when nothing is new: the banner shows no Import button. */
  canImport: boolean;
  /** Another profile owns the watch, so Import asks to move it first (spec profiles). */
  isOwnedElsewhere: boolean;
}

const counted = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

/**
 * What is new on a watch. Monitoring files (daily steps and heart rate, which the watch writes
 * by itself) are named apart, so they are never called activities.
 */
export function newFilesText(newFiles: number, newMonitoringFiles: number): string {
  const activities = newFiles - newMonitoringFiles;
  if (newMonitoringFiles === 0) return counted(activities, 'new activity', 'new activities');
  if (activities === 0) {
    return counted(newMonitoringFiles, 'new daily tracking file', 'new daily tracking files');
  }
  return `${counted(activities, 'new activity', 'new activities')} and ${counted(newMonitoringFiles, 'daily tracking file', 'daily tracking files')}`;
}

export function bannerItems(watches: WatchStatus[], profileId: string): BannerItem[] {
  return watches.map((watch) => ({
    watch,
    text: `${watch.model}: ${watch.newFiles > 0 ? newFilesText(watch.newFiles, watch.newMonitoringFiles) : 'Up to date'}`,
    canImport: watch.newFiles > 0,
    isOwnedElsewhere: watch.ownerId !== null && watch.ownerId !== profileId,
  }));
}

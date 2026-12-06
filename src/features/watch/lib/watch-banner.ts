// What the watch banner shows for each mounted watch (spec activity-import, "Detect a
// plugged-in watch"): "fenix 3 HR: 4 new activities" with an Import button, or "Up to date".
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';

export interface BannerItem {
  watch: WatchStatus;
  text: string;
  /** False when nothing is new: the banner shows no Import button. */
  canImport: boolean;
  /** Another profile owns the watch, so Import asks to move it first (spec profiles). */
  isOwnedElsewhere: boolean;
}

export function newActivitiesText(count: number): string {
  return `${String(count)} new ${count === 1 ? 'activity' : 'activities'}`;
}

export function bannerItems(watches: WatchStatus[], profileId: string): BannerItem[] {
  return watches.map((watch) => ({
    watch,
    text: `${watch.model}: ${watch.newFiles > 0 ? newActivitiesText(watch.newFiles) : 'Up to date'}`,
    canImport: watch.newFiles > 0,
    isOwnedElsewhere: watch.ownerId !== null && watch.ownerId !== profileId,
  }));
}

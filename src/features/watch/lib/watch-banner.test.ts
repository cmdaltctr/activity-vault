import { describe, expect, test } from 'vitest';

import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { bannerItems, newActivitiesText } from './watch-banner';

const ME = 'me';
const watch = (overrides: Partial<WatchStatus> = {}): WatchStatus => ({
  unitId: 1,
  model: 'fenix 3 HR',
  ownerId: ME,
  newFiles: 4,
  ...overrides,
});

describe('watch banner (spec activity-import, "Detect a plugged-in watch")', () => {
  test('known watch with new files: model, count and an Import button', () => {
    expect(bannerItems([watch()], ME)).toEqual([
      {
        watch: watch(),
        text: 'fenix 3 HR: 4 new activities',
        canImport: true,
        isOwnedElsewhere: false,
      },
    ]);
  });

  test('nothing new: "Up to date" and no Import button', () => {
    expect(bannerItems([watch({ newFiles: 0 })], ME)[0]).toMatchObject({
      text: 'fenix 3 HR: Up to date',
      canImport: false,
    });
  });

  test('one new file is singular', () => {
    expect(newActivitiesText(1)).toBe('1 new activity');
    expect(newActivitiesText(2)).toBe('2 new activities');
  });

  test('a watch owned by another profile is marked; a free watch is not', () => {
    const [owned, free] = bannerItems([watch({ ownerId: 'alex' }), watch({ ownerId: null })], ME);
    expect(owned?.isOwnedElsewhere).toBe(true);
    expect(free?.isOwnedElsewhere).toBe(false);
  });

  test('no watch mounted: no items, so the banner disappears', () => {
    expect(bannerItems([], ME)).toEqual([]);
  });
});

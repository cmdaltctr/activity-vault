import { describe, expect, test } from 'vitest';

import type { ImportPlan } from '../../../ipc/bindings/ImportPlan';
import {
  addFailure,
  addResult,
  progressText,
  scanText,
  skippedEntriesText,
  startCounts,
  summaryText,
} from './import-counts';

const PLAN: ImportPlan = {
  sessionId: 's1',
  total: 5,
  newFiles: [],
  duplicateFiles: 3,
  unreadableFiles: [],
  skippedEntries: 2,
};

describe('counting files (spec activity-import, "Import progress and summary")', () => {
  test('duplicate files found while scanning count as duplicates from the start', () => {
    expect(startCounts(PLAN)).toEqual({
      imported: 0,
      activityFiles: 0,
      activities: 0,
      duplicates: 3,
      notActivity: 0,
      failed: [],
      skippedEntries: 2,
    });
  });

  test('files that could not be read count as failed from the start, with a reason', () => {
    expect(startCounts({ ...PLAN, unreadableFiles: ['a.fit', 'b.fit'] }).failed).toEqual([
      { name: 'a.fit', reason: 'The file could not be read.' },
      { name: 'b.fit', reason: 'The file could not be read.' },
    ]);
  });

  test('each result adds to its own count', () => {
    let counts = startCounts({ ...PLAN, duplicateFiles: 0 });
    counts = addResult(counts, 'a.fit', { kind: 'saved', outcome: 'imported', activities: 1 });
    counts = addResult(counts, 'b.fit', {
      kind: 'saved',
      outcome: 'duplicate_file',
      activities: 1,
    });
    counts = addResult(counts, 'c.fit', {
      kind: 'saved',
      outcome: 'duplicate_activity',
      activities: 5,
    });
    counts = addResult(counts, 'd.fit', { kind: 'not_activity' });
    counts = addResult(counts, 'e.fit', { kind: 'damaged', reason: 'The file is not a FIT file.' });
    expect(counts).toEqual({
      imported: 1,
      activityFiles: 1,
      activities: 1,
      duplicates: 2,
      notActivity: 1,
      failed: [{ name: 'e.fit', reason: 'The file is not a FIT file.' }],
      skippedEntries: 2,
    });
  });

  test('activities count the legs of imported files only (design D5)', () => {
    let counts = startCounts({ ...PLAN, duplicateFiles: 0 });
    counts = addResult(counts, 'tri.fit', { kind: 'saved', outcome: 'imported', activities: 5 });
    counts = addResult(counts, 'walk.fit', { kind: 'saved', outcome: 'imported', activities: 1 });
    counts = addResult(counts, 'day.fit', { kind: 'saved', outcome: 'imported', activities: 0 });
    counts = addResult(counts, 'old.fit', {
      kind: 'saved',
      outcome: 'duplicate_file',
      activities: 5,
    });
    expect([counts.imported, counts.activities, counts.duplicates]).toEqual([3, 6, 1]);
  });

  test('activity files count the imported FIT activity files only, not monitoring or JSON files', () => {
    let counts = startCounts({ ...PLAN, duplicateFiles: 0 });
    counts = addResult(counts, 'tri.fit', { kind: 'saved', outcome: 'imported', activities: 5 });
    counts = addResult(counts, 'walk.fit', { kind: 'saved', outcome: 'imported', activities: 1 });
    counts = addResult(counts, 'day.fit', { kind: 'saved', outcome: 'imported', activities: 0 });
    counts = addResult(counts, 'old.fit', {
      kind: 'saved',
      outcome: 'duplicate_file',
      activities: 1,
    });
    expect([counts.imported, counts.activityFiles, counts.activities]).toEqual([3, 2, 6]);
  });

  test('a failed save is listed with its reason and does not change the input', () => {
    const before = startCounts(PLAN);
    const after = addFailure(before, 'x.fit', 'The disk is full.');
    expect(after.failed).toEqual([{ name: 'x.fit', reason: 'The disk is full.' }]);
    expect(before.failed).toEqual([]);
  });
});

describe('wording', () => {
  test('hides zero counts when files were imported', () => {
    const counts = {
      ...startCounts(PLAN),
      imported: 72,
      activityFiles: 72,
      activities: 72,
      duplicates: 0,
    };
    expect(summaryText(counts)).toBe('72 imported');
  });

  test('shows already saved instead of duplicates alongside new imports', () => {
    const counts = {
      ...startCounts(PLAN),
      imported: 1,
      activityFiles: 1,
      activities: 1,
      duplicates: 72,
    };
    expect(summaryText(counts)).toBe('1 imported, 72 already saved');
  });

  test('shows already saved alone when nothing new was imported', () => {
    const counts = { ...startCounts(PLAN), duplicates: 1 };
    expect(summaryText(counts)).toBe('1 already saved');
  });

  test('shows not an activity, failed counts, or 0 imported when everything is zero', () => {
    const withSkipped = { ...startCounts(PLAN), duplicates: 0, notActivity: 1 };
    const counts = addFailure(addFailure(withSkipped, 'a', 'r'), 'b', 'r');
    expect(summaryText(counts)).toBe('1 not an activity, 2 failed');

    const empty = { ...startCounts(PLAN), duplicates: 0 };
    expect(summaryText(empty)).toBe('0 imported');
  });

  /** The counts after importing these files: `activities` legs per file, 0 for monitoring. */
  function imported(...legsPerFile: number[]) {
    let counts = startCounts({ ...PLAN, duplicateFiles: 0 });
    legsPerFile.forEach((activities, index) => {
      const name = `f${String(index)}.fit`;
      counts = addResult(counts, name, { kind: 'saved', outcome: 'imported', activities });
    });
    return counts;
  }

  test('adds no activity note when every activity file holds one activity (design D5)', () => {
    expect(summaryText(imported(0, 0))).toBe('2 imported');
    expect(summaryText(imported(1, 1, 1, 0, 0, 0, 0))).toBe('7 imported');
    expect(summaryText(imported(1, 1, 1))).toBe('3 imported');
  });

  test('adds the activity count when a multisport file holds more than one', () => {
    expect(summaryText(imported(5))).toBe('1 imported (5 activities)');
    expect(summaryText({ ...imported(5), duplicates: 2 })).toBe(
      '1 imported (5 activities), 2 already saved',
    );
    expect(summaryText(imported(5, 2))).toBe('2 imported (7 activities)');
  });

  test('names the activity files when other files were imported with a multisport file', () => {
    expect(summaryText(imported(5, 0, 0))).toBe('3 imported (5 activities from 1 activity file)');
    expect(summaryText(imported(1, 1, 5, 0, 0, 0, 0))).toBe(
      '7 imported (7 activities from 3 activity files)',
    );
  });

  test('progress shows files done of total', () => {
    expect(progressText(3, 72)).toBe('Importing 3 of 72 files');
    expect(scanText(10, 72)).toBe('Reading 10 of 72 files');
  });

  test('scan before the first count says it is looking', () => {
    expect(scanText(0, 0)).toBe('Looking for activity files');
  });

  test('skipped zip entries', () => {
    expect(skippedEntriesText(0)).toBeNull();
    expect(skippedEntriesText(1)).toBe('1 unsafe zip entry was skipped.');
    expect(skippedEntriesText(4)).toBe('4 unsafe zip entries were skipped.');
  });
});

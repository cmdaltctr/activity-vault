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
    counts = addResult(counts, 'a.fit', { kind: 'saved', outcome: 'imported' });
    counts = addResult(counts, 'b.fit', { kind: 'saved', outcome: 'duplicate_file' });
    counts = addResult(counts, 'c.fit', { kind: 'saved', outcome: 'duplicate_activity' });
    counts = addResult(counts, 'd.fit', { kind: 'not_activity' });
    counts = addResult(counts, 'e.fit', { kind: 'damaged', reason: 'The file is not a FIT file.' });
    expect(counts).toEqual({
      imported: 1,
      duplicates: 2,
      notActivity: 1,
      failed: [{ name: 'e.fit', reason: 'The file is not a FIT file.' }],
      skippedEntries: 2,
    });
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
    const counts = { ...startCounts(PLAN), imported: 72, duplicates: 0 };
    expect(summaryText(counts)).toBe('72 imported');
  });

  test('shows already saved instead of duplicates alongside new imports', () => {
    const counts = { ...startCounts(PLAN), imported: 1, duplicates: 72 };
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

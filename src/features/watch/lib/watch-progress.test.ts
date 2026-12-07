import { describe, expect, test } from 'vitest';

import { formatBackupProgress, formatRestoreProgress } from './watch-progress';

describe('formatBackupProgress', () => {
  test('starts indeterminate while scanning watch files', () => {
    expect(formatBackupProgress(null)).toEqual({
      label: 'Scanning watch files...',
      value: 0,
      isIndeterminate: true,
    });
    expect(formatBackupProgress({ phase: 'scanning', done: 0, total: 0 }).isIndeterminate).toBe(
      true,
    );
  });

  test('advances monotonically across copying, verifying, and saving', () => {
    const midCopy = formatBackupProgress({ phase: 'copying', done: 200, total: 400 });
    expect(midCopy).toEqual({
      label: 'Copying watch files (200 / 400)',
      value: 38,
      isIndeterminate: false,
    });

    const endCopy = formatBackupProgress({ phase: 'copying', done: 400, total: 400 });
    expect(endCopy.value).toBe(75);

    const midVerify = formatBackupProgress({ phase: 'verifying', done: 200, total: 400 });
    expect(midVerify.value).toBeGreaterThan(endCopy.value);
    expect(midVerify.label).toBe('Verifying checksums (200 / 400)');

    const saving = formatBackupProgress({ phase: 'finalising', done: 400, total: 400 });
    expect(saving).toEqual({
      label: 'Saving snapshot...',
      value: 99,
      isIndeterminate: false,
    });
  });
});

describe('formatRestoreProgress', () => {
  test('shows indeterminate while verifying or scanning, then percentage while writing', () => {
    expect(formatRestoreProgress(null).isIndeterminate).toBe(true);
    expect(formatRestoreProgress({ phase: 'scanning', done: 0, total: 0 }).label).toBe(
      'Checking watch files...',
    );
    expect(formatRestoreProgress({ phase: 'writing', done: 3, total: 4 })).toEqual({
      label: 'Copying to GARMIN/NEWFILES (3 / 4)',
      value: 75,
      isIndeterminate: false,
    });
  });
});

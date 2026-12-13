import { Channel } from '@tauri-apps/api/core';
import { describe, expect, it } from 'vitest';

import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';
import {
  deleteWatchSnapshot,
  listWatchSnapshots,
  planWatchRestore,
  restoreWatchActivities,
  restoreWatchSnapshot,
  sendCourseToWatch,
  sendWorkoutToWatch,
  sendWorkoutWithCourseToWatch,
  setWatchAutoBackup,
  takeWatchSnapshot,
  verifyWatchSnapshot,
} from './watch-ops';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const UNIT = 3_900_000_001;
const SNAP = '2026-12-06T105045';
const SAMPLE_BYTES = new Uint8Array([14, 16, 46, 70, 73, 84]);

const cases: WrapperCase[] = [
  ['listWatchSnapshots', () => listWatchSnapshots(UNIT), 'list_watch_snapshots', { unitId: UNIT }],
  [
    'takeWatchSnapshot',
    () => takeWatchSnapshot(UNIT),
    'take_watch_snapshot',
    { unitId: UNIT, onProgress: expect.any(Channel) as unknown },
  ],
  [
    'verifyWatchSnapshot',
    () => verifyWatchSnapshot(UNIT, SNAP),
    'verify_watch_snapshot',
    { unitId: UNIT, snapshotId: SNAP },
  ],
  [
    'deleteWatchSnapshot',
    () => deleteWatchSnapshot(UNIT, SNAP),
    'delete_watch_snapshot',
    { unitId: UNIT, snapshotId: SNAP },
  ],
  [
    'setWatchAutoBackup',
    () => setWatchAutoBackup(ID, UNIT, true),
    'set_watch_auto_backup',
    { id: ID, unitId: UNIT, enabled: true },
  ],
  [
    'planWatchRestore',
    () => planWatchRestore(UNIT, SNAP, ['settings', 'sports']),
    'plan_watch_restore',
    { unitId: UNIT, snapshotId: SNAP, groups: ['settings', 'sports'] },
  ],
  [
    'restoreWatchSnapshot',
    () => restoreWatchSnapshot(UNIT, SNAP, ['settings']),
    'restore_watch_snapshot',
    {
      unitId: UNIT,
      snapshotId: SNAP,
      groups: ['settings'],
      onProgress: expect.any(Channel) as unknown,
    },
  ],
  [
    'restoreWatchActivities',
    () => restoreWatchActivities(UNIT, [12, 18]),
    'restore_watch_activities',
    { unitId: UNIT, activityIds: [12, 18], onProgress: expect.any(Channel) as unknown },
  ],
  [
    'sendCourseToWatch',
    () => sendCourseToWatch(UNIT, 'Arthurs Seat', SAMPLE_BYTES),
    'send_course_to_watch',
    { unitId: UNIT, name: 'Arthurs Seat', bytes: [14, 16, 46, 70, 73, 84] },
  ],
  [
    'sendWorkoutToWatch',
    () => sendWorkoutToWatch(UNIT, '4x400', SAMPLE_BYTES),
    'send_workout_to_watch',
    { unitId: UNIT, name: '4x400', bytes: [14, 16, 46, 70, 73, 84] },
  ],
  [
    'sendWorkoutWithCourseToWatch',
    () =>
      sendWorkoutWithCourseToWatch(
        UNIT,
        { name: 'Z2 Walk', bytes: SAMPLE_BYTES },
        { name: 'Park Loop', bytes: new Uint8Array([1, 2]) },
      ),
    'send_workout_with_course_to_watch',
    {
      unitId: UNIT,
      workout: { name: 'Z2 Walk', bytes: [14, 16, 46, 70, 73, 84] },
      course: { name: 'Park Loop', bytes: [1, 2] },
    },
  ],
];

describe('watch-ops IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('passes update_pending errors cleanly from sendCourseToWatch', async () => {
    await expectIpcError(() => sendCourseToWatch(UNIT, 'Course', SAMPLE_BYTES), {
      kind: 'update_pending',
      message: 'An update is being installed',
    });
  });
});

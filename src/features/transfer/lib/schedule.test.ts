import { Decoder, Encoder, Profile, Stream, Utils } from '@garmin/fitsdk';
import { describe, expect, test } from 'vitest';

import {
  decodeSchedule,
  encodeSchedule,
  fitTimestampToLocalDate,
  localDateToFitTimestamp,
  MAX_WATCH_SCHEDULE_WORKOUTS,
  mergeSchedules,
  planScheduleSync,
  type CalendarWorkoutAssignment,
  type SchedulableWorkoutTemplate,
  type ScheduleFitEntry,
} from './schedule';
import { encodeWorkout, WORKOUT_MANUFACTURER, WORKOUT_PRODUCT, type WorkoutBlock } from './workout';

const FIT_EPOCH_UNIX_S = Utils.FIT_EPOCH_MS / 1000;

const SAMPLE_BLOCKS: WorkoutBlock[] = [
  {
    kind: 'step',
    stepType: 'active',
    notes: '',
    duration: { kind: 'time', seconds: 1800 },
    target: { kind: 'open' },
  },
];

function makeEntry(overrides: Partial<ScheduleFitEntry> = {}): ScheduleFitEntry {
  return {
    manufacturer: WORKOUT_MANUFACTURER,
    product: WORKOUT_PRODUCT,
    serialNumber: 1001,
    timeCreated: 1_165_500_000,
    completed: false,
    type: 'workout',
    scheduledTime: localDateToFitTimestamp('2026-12-08'),
    ...overrides,
  };
}

describe('localDateToFitTimestamp and fitTimestampToLocalDate (D3)', () => {
  test('converts YYYY-MM-DD using pure UTC calendar arithmetic regardless of TZ', () => {
    expect(localDateToFitTimestamp('1989-12-31')).toBe(0);
    expect(localDateToFitTimestamp('1990-01-01')).toBe(86_400);

    const dec7 = Date.UTC(2026, 11, 7, 0, 0, 0) / 1000 - FIT_EPOCH_UNIX_S;
    expect(localDateToFitTimestamp('2026-12-07')).toBe(dec7);

    // DST transition days in Europe/London and America/Los_Angeles plus leap day.
    const dates = [
      '1989-12-31',
      '2024-02-29',
      '2026-03-08',
      '2026-03-29',
      '2026-10-25',
      '2026-11-01',
      '2026-12-31',
      '2027-01-01',
    ];
    for (const date of dates) {
      const ts = localDateToFitTimestamp(date);
      expect(fitTimestampToLocalDate(ts)).toBe(date);
      // Noon and 23:59:59 on the same local day resolve to the same calendar date.
      expect(fitTimestampToLocalDate(ts + 43_200)).toBe(date);
      expect(fitTimestampToLocalDate(ts + 86_399)).toBe(date);
    }

    expect(fitTimestampToLocalDate(localDateToFitTimestamp('2026-12-07') + 86_400)).toBe(
      '2026-12-08',
    );
  });

  test('rejects invalid date formats, impossible calendar dates, and out-of-range dates', () => {
    const badFormatDates = [
      '',
      '2026-2-5',
      '2026/02/05',
      ' 2026-02-05',
      '2026-02-05 ',
      '2026-02-05T00:00:00Z',
    ];
    for (const bad of badFormatDates) {
      expect(() => localDateToFitTimestamp(bad), `expected "${bad}" to throw`).toThrow(
        /expected YYYY-MM-DD/,
      );
    }

    const impossibleDates = [
      '2026-00-10',
      '2026-13-10',
      '2026-01-00',
      '2026-01-32',
      '2026-02-30',
      '2025-02-29',
      '2026-04-31',
      '2026-13-01',
    ];
    for (const bad of impossibleDates) {
      expect(() => localDateToFitTimestamp(bad), `expected "${bad}" to throw`).toThrow(
        /Invalid calendar date/,
      );
    }

    for (const outOfRange of ['1989-12-30', '1970-01-01', '2126-02-07']) {
      expect(
        () => localDateToFitTimestamp(outOfRange),
        `expected "${outOfRange}" to throw`,
      ).toThrow(/outside the FIT timestamp range/);
    }
  });

  test('fitTimestampToLocalDate handles uint32 bounds and rejects invalid FIT timestamps', () => {
    expect(fitTimestampToLocalDate(0)).toBe('1989-12-31');
    expect(fitTimestampToLocalDate(0xffff_ffff)).toBe('2126-02-06');

    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 0x1_0000_0000]) {
      expect(() => fitTimestampToLocalDate(bad)).toThrow(/FIT timestamp must be an integer/);
    }
  });
});

describe('encodeSchedule and decodeSchedule (D2, D4)', () => {
  test('round-trips schedule entries paired with an encoded workout FIT identity', () => {
    const workoutId = { serialNumber: 55_123_456, timeCreated: 1_165_500_000 };
    const workoutBytes = encodeWorkout(
      { name: 'Threshold', sport: 'running', notes: '', blocks: SAMPLE_BLOCKS },
      workoutId,
    );

    const workoutDecoded = new Decoder(Stream.fromByteArray(workoutBytes)).read({
      convertDateTimesToDates: false,
    }) as {
      messages: {
        fileIdMesgs?: Array<{
          manufacturer?: string;
          product?: number;
          serialNumber?: number;
          timeCreated?: number;
        }>;
      };
      errors: unknown[];
    };
    expect(workoutDecoded.errors).toEqual([]);
    const fileId = workoutDecoded.messages.fileIdMesgs?.[0];

    const entries: ScheduleFitEntry[] = [
      {
        manufacturer: WORKOUT_MANUFACTURER,
        product: WORKOUT_PRODUCT,
        serialNumber: workoutId.serialNumber,
        timeCreated: workoutId.timeCreated,
        completed: false,
        type: 'workout',
        scheduledTime: localDateToFitTimestamp('2026-12-10'),
      },
      {
        manufacturer: 255,
        product: 42,
        serialNumber: 99,
        timeCreated: 1_165_400_000,
        completed: true,
        type: 'course',
        scheduledTime: localDateToFitTimestamp('2026-12-12'),
      },
    ];

    const scheduleBytes = encodeSchedule(entries, {
      serialNumber: 777,
      timeCreated: 1_165_500_123,
    });

    const rawDecoded = new Decoder(Stream.fromByteArray(scheduleBytes)).read({
      convertDateTimesToDates: false,
    }) as {
      messages: {
        fileIdMesgs?: Array<{
          type?: string;
          manufacturer?: string;
          product?: number;
          serialNumber?: number;
          timeCreated?: number;
        }>;
      };
      errors: unknown[];
    };
    expect(rawDecoded.errors).toEqual([]);
    expect(rawDecoded.messages.fileIdMesgs?.[0]).toMatchObject({
      type: 'schedules',
      manufacturer: WORKOUT_MANUFACTURER,
      product: WORKOUT_PRODUCT,
      serialNumber: 777,
      timeCreated: 1_165_500_123,
    });

    const decoded = decodeSchedule(scheduleBytes);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.entries).toHaveLength(2);

    const first = decoded.entries[0];
    expect(first).toEqual(entries[0]);
    expect(first?.manufacturer).toBe(fileId?.manufacturer);
    expect(first?.product).toBe(fileId?.product);
    expect(first?.serialNumber).toBe(fileId?.serialNumber);
    expect(first?.timeCreated).toBe(fileId?.timeCreated);
    expect(fitTimestampToLocalDate(first?.scheduledTime ?? 0)).toBe('2026-12-10');

    // Manufacturer 255 is decoded by the FIT profile as 'development'.
    expect(decoded.entries[1]).toEqual({
      ...entries[1],
      manufacturer: 'development',
    });
  });

  test('encodes and decodes a valid empty schedule file (0 entries)', () => {
    const bytes = encodeSchedule([]);
    const decoded = decodeSchedule(bytes);
    expect(decoded).toEqual({ ok: true, entries: [] });
  });

  test('preserves external entries with boundary uint16/uint32 values or omitted optional fields', () => {
    const boundaryEntry = makeEntry({
      product: 0xfffe,
      serialNumber: 0xffff_ffff,
      timeCreated: 0,
      scheduledTime: 0,
    });
    const zeroSerialEntry = makeEntry({ product: 0, serialNumber: 0 });
    const bytes = encodeSchedule([boundaryEntry, zeroSerialEntry]);
    const decoded = decodeSchedule(bytes);
    expect(decoded).toEqual({ ok: true, entries: [boundaryEntry, zeroSerialEntry] });
    // 0xFFFF is the FIT uint16 invalid sentinel, accepted on encode and decoded as omitted (0).
    expect(() => encodeSchedule([makeEntry({ product: 0xffff })])).not.toThrow();

    // Omitted product and completed default to 0 and false when decoding external watch files.
    const writeRaw = (enc: Encoder, mesgNum: number, fields: Record<string, unknown>): void => {
      enc.onMesg(mesgNum, fields);
    };
    const enc = new Encoder();
    writeRaw(enc, Profile.MesgNum.FILE_ID ?? 0, {
      type: 'schedules',
      manufacturer: WORKOUT_MANUFACTURER,
      product: WORKOUT_PRODUCT,
      serialNumber: 1,
      timeCreated: 1_165_500_000,
    });
    writeRaw(enc, Profile.MesgNum.SCHEDULE ?? 28, {
      manufacturer: WORKOUT_MANUFACTURER,
      serialNumber: 5,
      timeCreated: 1_165_500_000,
      type: 'workout',
      scheduledTime: 1_165_536_000,
    });
    expect(decodeSchedule(enc.close())).toEqual({
      ok: true,
      entries: [
        {
          manufacturer: WORKOUT_MANUFACTURER,
          product: 0,
          serialNumber: 5,
          timeCreated: 1_165_500_000,
          completed: false,
          type: 'workout',
          scheduledTime: 1_165_536_000,
        },
      ],
    });
  });

  test('reports failure on empty, non-FIT, corrupt, wrong-type, or malformed schedule files', () => {
    const emptyRes = decodeSchedule(new Uint8Array(0));
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) expect(emptyRes.reason).toMatch(/not a valid FIT file/);

    const nonFitRes = decodeSchedule(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(nonFitRes.ok).toBe(false);
    if (!nonFitRes.ok) expect(nonFitRes.reason).toMatch(/not a valid FIT file/);

    const valid = encodeSchedule([makeEntry()]);
    const truncated = valid.slice(0, valid.length - 5);
    const truncRes = decodeSchedule(truncated);
    expect(truncRes.ok).toBe(false);
    if (!truncRes.ok) expect(truncRes.reason).toMatch(/integrity check/);

    const badCrc = new Uint8Array(valid);
    badCrc[badCrc.length - 1] = (badCrc[badCrc.length - 1] ?? 0) ^ 0xff;
    const crcRes = decodeSchedule(badCrc);
    expect(crcRes.ok).toBe(false);
    if (!crcRes.ok) expect(crcRes.reason).toMatch(/integrity check/);

    // Valid FIT file, but a workout rather than schedules.
    const workoutBytes = encodeWorkout({
      name: 'Not Schedule',
      sport: 'running',
      notes: '',
      blocks: SAMPLE_BLOCKS,
    });
    const wrongType = decodeSchedule(workoutBytes);
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) expect(wrongType.reason).toMatch(/not a FIT schedules file/);

    const writeRaw = (enc: Encoder, mesgNum: number, fields: Record<string, unknown>): void => {
      enc.onMesg(mesgNum, fields);
    };

    // Valid FIT file missing FILE_ID altogether.
    const noFileIdEnc = new Encoder();
    writeRaw(noFileIdEnc, Profile.MesgNum.SCHEDULE ?? 28, {
      manufacturer: WORKOUT_MANUFACTURER,
      product: WORKOUT_PRODUCT,
      serialNumber: 1,
      timeCreated: 1_165_500_000,
      completed: 0,
      type: 'workout',
      scheduledTime: 1_165_536_000,
    });
    const noFileIdRes = decodeSchedule(noFileIdEnc.close());
    expect(noFileIdRes.ok).toBe(false);
    if (!noFileIdRes.ok) expect(noFileIdRes.reason).toMatch(/not a FIT schedules file/);

    // Malformed SCHEDULE messages: missing manufacturer, timeCreated, scheduledTime, or bad type/completed.
    const malformedCases: Array<Record<string, unknown>> = [
      {
        product: 1,
        serialNumber: 1,
        timeCreated: 100,
        completed: 0,
        type: 'workout',
        scheduledTime: 200,
      },
      {
        manufacturer: 'garmin',
        product: 1,
        serialNumber: 1,
        completed: 0,
        type: 'workout',
        scheduledTime: 200,
      },
      {
        manufacturer: 'garmin',
        product: 1,
        serialNumber: 1,
        timeCreated: 100,
        completed: 0,
        type: 'workout',
      },
      {
        manufacturer: 'garmin',
        product: 1,
        serialNumber: 1,
        timeCreated: 100,
        completed: 2,
        type: 'workout',
        scheduledTime: 200,
      },
      {
        manufacturer: 'garmin',
        product: 1,
        serialNumber: 1,
        timeCreated: 100,
        completed: 0,
        type: 99,
        scheduledTime: 200,
      },
    ];
    for (const badMesg of malformedCases) {
      const enc = new Encoder();
      writeRaw(enc, Profile.MesgNum.FILE_ID ?? 0, {
        type: 'schedules',
        manufacturer: WORKOUT_MANUFACTURER,
        product: WORKOUT_PRODUCT,
        serialNumber: 1,
        timeCreated: 1_165_500_000,
      });
      writeRaw(enc, Profile.MesgNum.SCHEDULE ?? 28, badMesg);
      const res = decodeSchedule(enc.close());
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toMatch(/unreadable schedule entry/);
    }
  });

  test('encodeSchedule validates file identity options and schedule entry fields', () => {
    expect(() => encodeSchedule([], { serialNumber: 0 })).toThrow(/serialNumber/);
    expect(() => encodeSchedule([], { timeCreated: -1 })).toThrow(/timeCreated/);

    expect(() => encodeSchedule([makeEntry({ manufacturer: '' })])).toThrow(/manufacturer/);
    expect(() => encodeSchedule([makeEntry({ product: -1 })])).toThrow(/product/);
    expect(() => encodeSchedule([makeEntry({ product: 0x1_0000 })])).toThrow(/product/);
    expect(() => encodeSchedule([makeEntry({ serialNumber: -1 })])).toThrow(/serialNumber/);
    expect(() => encodeSchedule([makeEntry({ timeCreated: -1 })])).toThrow(/timeCreated/);
    expect(() => encodeSchedule([makeEntry({ scheduledTime: -1 })])).toThrow(/scheduledTime/);
  });
});

describe('mergeSchedules (D4)', () => {
  test('merges local and external entries, deduplicates, and sorts deterministically', () => {
    const t1 = localDateToFitTimestamp('2026-12-10');
    const t2 = localDateToFitTimestamp('2026-12-12');

    const localLate = makeEntry({ serialNumber: 200, timeCreated: 1000, scheduledTime: t2 });
    const localEarlyNewer = makeEntry({ serialNumber: 100, timeCreated: 1200, scheduledTime: t1 });
    const localEarlyOlder = makeEntry({ serialNumber: 100, timeCreated: 1000, scheduledTime: t1 });
    const localEarlyDup = makeEntry({
      serialNumber: 100,
      timeCreated: 1000,
      scheduledTime: t1,
      completed: true,
    });
    const watchDup = makeEntry({
      serialNumber: 100,
      timeCreated: 1000,
      scheduledTime: t1,
      completed: true,
    });
    const externalSameDay = makeEntry({
      serialNumber: 50,
      timeCreated: 900,
      scheduledTime: t1,
      type: 'course',
    });

    const localSnapshot = [localLate, localEarlyNewer, localEarlyOlder, localEarlyDup];
    const watchSnapshot = [watchDup, externalSameDay];
    const merged = mergeSchedules(localSnapshot, watchSnapshot);

    // Input arrays must not be mutated.
    expect(localSnapshot).toEqual([localLate, localEarlyNewer, localEarlyOlder, localEarlyDup]);
    expect(watchSnapshot).toEqual([watchDup, externalSameDay]);

    // Sorted by (scheduledTime, serialNumber, timeCreated); first local entry wins on duplicate key.
    expect(merged).toEqual([externalSameDay, localEarlyOlder, localEarlyNewer, localLate]);
  });
});

describe('planScheduleSync ownership of existing watch entries (D4)', () => {
  const mon = localDateToFitTimestamp('2026-12-07');
  const wed = localDateToFitTimestamp('2026-12-09');
  const fri = localDateToFitTimestamp('2026-12-11');
  const keptTemplate: SchedulableWorkoutTemplate = {
    id: 'w1',
    name: 'Easy Run',
    sport: 'running',
    notes: '',
    blocks: SAMPLE_BLOCKS,
    serialNumber: 1001,
    timeCreated: 2000,
  };
  // Other sources that happen to use a serial this app once used: each differs from this
  // app's identity in one field only, so both identity checks are needed to keep them.
  const otherMaker = makeEntry({
    manufacturer: 'development',
    serialNumber: 1002,
    timeCreated: 700,
    scheduledTime: fri,
  });
  const otherProduct = makeEntry({
    product: 65534,
    serialNumber: 1002,
    timeCreated: 800,
    scheduledTime: fri,
  });
  const garminConnect = makeEntry({ product: 65534, serialNumber: 9999, scheduledTime: mon });

  test('removes entries this app wrote for moved and deleted workouts and keeps other sources', () => {
    const staleMon = makeEntry({ serialNumber: 1001, timeCreated: 1500, scheduledTime: mon });
    const deletedWorkout = makeEntry({ serialNumber: 1002, timeCreated: 1500, scheduledTime: fri });

    // The deleted template is no longer in `templates`; only its serial is remembered.
    const plan = planScheduleSync({
      templates: [keptTemplate],
      assignments: [{ date: '2026-12-09', workoutId: 'w1' }],
      deletedSerialNumbers: [1002],
      fromDate: '2026-12-07',
      existingWatchEntries: [staleMon, deletedWorkout, garminConnect, otherMaker, otherProduct],
    });

    const movedToWed = makeEntry({ serialNumber: 1001, timeCreated: 2000, scheduledTime: wed });
    expect(plan.mergedEntries).toEqual([garminConnect, movedToWed, otherMaker, otherProduct]);
    expect(plan.preservedWatchEntries).toBe(3);
    expect(plan.removedWatchEntries).toBe(2);
  });

  test('a deleted workout that was never synced removes nothing', () => {
    const plan = planScheduleSync({
      templates: [keptTemplate],
      assignments: [{ date: '2026-12-09', workoutId: 'w1' }],
      deletedSerialNumbers: [1003],
      fromDate: '2026-12-07',
      existingWatchEntries: [garminConnect, otherMaker, otherProduct],
    });

    expect(plan.mergedEntries).toHaveLength(4);
    expect(plan.preservedWatchEntries).toBe(3);
    expect(plan.removedWatchEntries).toBe(0);
  });

  test('re-syncing the same plan counts its own entries as neither preserved nor removed', () => {
    const sameAsLocal = makeEntry({ serialNumber: 1001, timeCreated: 2000, scheduledTime: wed });
    const plan = planScheduleSync({
      templates: [keptTemplate],
      assignments: [{ date: '2026-12-09', workoutId: 'w1' }],
      fromDate: '2026-12-07',
      existingWatchEntries: [sameAsLocal],
    });

    expect(plan.mergedEntries).toEqual([sameAsLocal]);
    expect(plan.preservedWatchEntries).toBe(0);
    expect(plan.removedWatchEntries).toBe(0);
  });
});

describe('planScheduleSync (D2, D5, D7)', () => {
  test('pairs upcoming assignments with distinct templates, filters past dates, and preserves external entries', () => {
    const templates: SchedulableWorkoutTemplate[] = [
      {
        id: 'w1',
        name: 'Easy Run',
        sport: 'running',
        notes: '',
        blocks: SAMPLE_BLOCKS,
        serialNumber: 1001,
        timeCreated: 1_165_500_000,
      },
      {
        id: 'w2',
        name: 'Unscheduled',
        sport: 'running',
        notes: '',
        blocks: SAMPLE_BLOCKS,
        serialNumber: 1002,
        timeCreated: 1_165_500_100,
      },
    ];

    const assignments: CalendarWorkoutAssignment[] = [
      { date: '2026-12-06', workoutId: 'w1' }, // past -> excluded
      { date: '2026-12-07', workoutId: 'w1' }, // today -> included
      { date: '2026-12-09', workoutId: 'w1' }, // future duplicate template -> 1 workout, 2 entries
      { date: '2026-12-10', workoutId: 'missing' }, // orphaned -> ignored
    ];

    const staleW2 = makeEntry({
      serialNumber: 1002,
      timeCreated: 1_165_500_100,
      scheduledTime: localDateToFitTimestamp('2026-12-08'),
    });
    const external = makeEntry({
      serialNumber: 8888,
      timeCreated: 1_165_000_000,
      scheduledTime: localDateToFitTimestamp('2026-12-08'),
    });

    const plan = planScheduleSync({
      templates,
      assignments,
      fromDate: '2026-12-07',
      existingWatchEntries: [staleW2, external],
    });

    expect(plan.workouts).toHaveLength(1);
    expect(plan.workouts[0]?.id).toBe('w1');
    expect(plan.localEntries).toHaveLength(2);
    expect(plan.mergedEntries).toEqual([
      makeEntry({
        serialNumber: 1001,
        timeCreated: 1_165_500_000,
        scheduledTime: localDateToFitTimestamp('2026-12-07'),
      }),
      external,
      makeEntry({
        serialNumber: 1001,
        timeCreated: 1_165_500_000,
        scheduledTime: localDateToFitTimestamp('2026-12-09'),
      }),
    ]);
    // w2 is still saved but has no upcoming date, so its old watch entry is removed.
    expect(plan.preservedWatchEntries).toBe(1);
    expect(plan.removedWatchEntries).toBe(1);
    expect(plan.exceedsWorkoutLimit).toBe(false);
  });

  test('flags when distinct upcoming workouts exceed MAX_WATCH_SCHEDULE_WORKOUTS (20)', () => {
    expect(MAX_WATCH_SCHEDULE_WORKOUTS).toBe(20);

    const makeTemplates = (count: number): SchedulableWorkoutTemplate[] =>
      Array.from({ length: count }, (_, i) => ({
        id: `w-${String(i + 1)}`,
        name: `Workout ${String(i + 1)}`,
        sport: 'running' as const,
        notes: '',
        blocks: SAMPLE_BLOCKS,
        serialNumber: 2000 + i,
        timeCreated: 1_165_500_000 + i,
      }));

    const twenty = makeTemplates(20);
    const twentyPlan = planScheduleSync({
      templates: twenty,
      assignments: twenty.map((t) => ({ date: '2026-12-10', workoutId: t.id })),
      fromDate: '2026-12-07',
    });
    expect(twentyPlan.workouts).toHaveLength(20);
    expect(twentyPlan.mergedEntries).toHaveLength(20);
    expect(twentyPlan.exceedsWorkoutLimit).toBe(false);

    const twentyOne = makeTemplates(21);
    const twentyOnePlan = planScheduleSync({
      templates: twentyOne,
      assignments: twentyOne.map((t) => ({ date: '2026-12-10', workoutId: t.id })),
      fromDate: '2026-12-07',
    });
    expect(twentyOnePlan.workouts).toHaveLength(21);
    expect(twentyOnePlan.mergedEntries).toHaveLength(21);
    expect(twentyOnePlan.exceedsWorkoutLimit).toBe(true);
  });
});

import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import type { SaveWorkoutTemplateInput } from './bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from './bindings/SetCalendarEntryInput';
import {
  deleteCalendarEntry,
  deleteWorkoutTemplate,
  getCalendarYearDays,
  getTrainingCalendar,
  listCalendarActivities,
  readWatchSchedule,
  saveWorkoutTemplate,
  setCalendarEntry,
  syncTrainingCalendarToWatch,
  watchScheduleSupport,
} from './calendar';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const TEMPLATE_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const ENTRY_ID = '1f8fad5b-d9cb-469f-a165-70867728950e';
const UNIT = 3_900_000_001;

const TEMPLATE_INPUT: SaveWorkoutTemplateInput = {
  name: '4x400',
  sport: 'running',
  notes: 'Track session',
  routeId: 'route-1',
  clearRoute: false,
  blocks: [
    {
      kind: 'step',
      stepType: 'warmup',
      notes: '',
      duration: { kind: 'time', seconds: 600 },
      target: { kind: 'open' },
    },
    {
      kind: 'repeat',
      repeatCount: 4,
      steps: [
        {
          stepType: 'active',
          notes: 'Strong',
          duration: { kind: 'distance', metres: 400 },
          target: { kind: 'pace', fastSecondsPerKm: 240, slowSecondsPerKm: 255 },
        },
        {
          stepType: 'recovery',
          notes: '',
          duration: { kind: 'time', seconds: 90 },
          target: { kind: 'heart_rate_zone', zone: 1 },
        },
      ],
    },
  ],
};

const ENTRY_INPUT: SetCalendarEntryInput = {
  templateId: TEMPLATE_ID,
  date: '2026-04-01',
  clearRoute: false,
};

const cases: WrapperCase[] = [
  [
    'listCalendarActivities',
    () => listCalendarActivities('2026-03-01', '2026-03-31'),
    'list_calendar_activities',
    { startDate: '2026-03-01', endDate: '2026-03-31' },
  ],
  [
    'getCalendarYearDays',
    () => getCalendarYearDays(2026),
    'get_calendar_year_days',
    { year: 2026 },
  ],
  ['getTrainingCalendar', () => getTrainingCalendar(), 'get_training_calendar', {}],
  [
    'saveWorkoutTemplate',
    () => saveWorkoutTemplate(TEMPLATE_INPUT),
    'save_workout_template',
    { input: TEMPLATE_INPUT },
  ],
  [
    'deleteWorkoutTemplate',
    () => deleteWorkoutTemplate(TEMPLATE_ID),
    'delete_workout_template',
    { templateId: TEMPLATE_ID },
  ],
  [
    'setCalendarEntry',
    () => setCalendarEntry(ENTRY_INPUT),
    'set_calendar_entry',
    { input: ENTRY_INPUT },
  ],
  [
    'deleteCalendarEntry',
    () => deleteCalendarEntry(ENTRY_ID),
    'delete_calendar_entry',
    { entryId: ENTRY_ID },
  ],
  [
    'watchScheduleSupport',
    () => watchScheduleSupport(UNIT),
    'watch_schedule_support',
    { unitId: UNIT },
  ],
  [
    'syncTrainingCalendarToWatch',
    () =>
      syncTrainingCalendarToWatch(UNIT, [
        { name: 'workout.fit', bytes: new Uint8Array([14, 16, 46]) },
        { name: 'schedule.fit', bytes: new Uint8Array([70, 73, 84]) },
      ]),
    'sync_training_calendar_to_watch',
    {
      unitId: UNIT,
      files: [
        { name: 'workout.fit', bytes: [14, 16, 46] },
        { name: 'schedule.fit', bytes: [70, 73, 84] },
      ],
    },
  ],
];

describe('calendar IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('readWatchSchedule returns null when Rust sends 0 bytes', async () => {
    const sent: [string, unknown][] = [];
    mockIPC((cmd, payload) => {
      sent.push([cmd, payload]);
      return new ArrayBuffer(0);
    });
    await expect(readWatchSchedule(UNIT)).resolves.toBeNull();
    expect(sent).toEqual([['read_watch_schedule', { unitId: UNIT }]]);
  });

  it('readWatchSchedule returns a Uint8Array when bytes are present', async () => {
    const payload = new Uint8Array([14, 16, 46, 70, 73, 84]);
    mockIPC(() => payload.buffer);
    const result = await readWatchSchedule(UNIT);
    expect(result).toBeInstanceOf(Uint8Array);
    expect(Array.from(result ?? [])).toEqual([14, 16, 46, 70, 73, 84]);
  });

  it('maps update_pending errors cleanly from syncTrainingCalendarToWatch', async () => {
    await expectIpcError(
      () =>
        syncTrainingCalendarToWatch(UNIT, [{ name: 'schedule.fit', bytes: new Uint8Array([1]) }]),
      {
        kind: 'update_pending',
        message: 'An update is being installed',
      },
    );
  });

  it('maps invalid_input errors cleanly from listCalendarActivities', async () => {
    await expectIpcError(() => listCalendarActivities('2026-03-31', '2026-03-01'), {
      kind: 'invalid_input',
      message: 'Start date must be on or before end date.',
    });
  });
});

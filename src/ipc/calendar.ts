/**
 * Typed wrappers for training calendar queries, profile workout templates/entries, and
 * watch schedule sync commands (task 4.2). Rust: `src-tauri/src/commands/calendar.rs`.
 */
import type { CalendarActivityRow } from './bindings/CalendarActivityRow';
import type { CalendarEntry } from './bindings/CalendarEntry';
import type { CalendarYearDay } from './bindings/CalendarYearDay';
import type { SavedWorkoutBlock } from './bindings/SavedWorkoutBlock';
import type { SavedWorkoutDuration } from './bindings/SavedWorkoutDuration';
import type { SavedWorkoutIntensity } from './bindings/SavedWorkoutIntensity';
import type { SavedWorkoutInterval } from './bindings/SavedWorkoutInterval';
import type { SavedWorkoutTarget } from './bindings/SavedWorkoutTarget';
import type { SavedWorkoutTemplate } from './bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from './bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from './bindings/SetCalendarEntryInput';
import type { TrainingCalendar } from './bindings/TrainingCalendar';
import type { WatchScheduleSupport } from './bindings/WatchScheduleSupport';
import type { WriteOutcome } from './bindings/WriteOutcome';
import { invokeTyped } from './invoke';

export type {
  CalendarActivityRow,
  CalendarEntry,
  CalendarYearDay,
  SavedWorkoutBlock,
  SavedWorkoutDuration,
  SavedWorkoutIntensity,
  SavedWorkoutInterval,
  SavedWorkoutTarget,
  SavedWorkoutTemplate,
  SaveWorkoutTemplateInput,
  SetCalendarEntryInput,
  TrainingCalendar,
  WatchScheduleSupport,
  WriteOutcome,
};

/** One encoded `.FIT` file passed to `syncTrainingCalendarToWatch`. */
export interface ScheduleSyncFileInput {
  name: string;
  bytes: Uint8Array;
}

/** Completed activities whose local date falls in `[startDate, endDate]` (inclusive, `YYYY-MM-DD`). */
export function listCalendarActivities(
  startDate: string,
  endDate: string,
): Promise<CalendarActivityRow[]> {
  return invokeTyped('list_calendar_activities', { startDate, endDate });
}

/** Active local dates in `year` with activity counts and distinct sport keys. */
export function getCalendarYearDays(year: number): Promise<CalendarYearDay[]> {
  return invokeTyped('get_calendar_year_days', { year });
}

/** Loads `training-calendar.json` for the open profile. */
export function getTrainingCalendar(): Promise<TrainingCalendar> {
  return invokeTyped('get_training_calendar');
}

/** Creates or updates a saved workout template in the open profile. */
export function saveWorkoutTemplate(
  input: SaveWorkoutTemplateInput,
): Promise<SavedWorkoutTemplate> {
  return invokeTyped('save_workout_template', { input });
}

/** Deletes a saved workout template and all calendar entries referencing it. */
export function deleteWorkoutTemplate(templateId: string): Promise<void> {
  return invokeTyped('delete_workout_template', { templateId });
}

/** Creates or moves a scheduled calendar entry in the open profile. */
export function setCalendarEntry(input: SetCalendarEntryInput): Promise<CalendarEntry> {
  return invokeTyped('set_calendar_entry', { input });
}

/** Deletes a scheduled calendar entry by ID. */
export function deleteCalendarEntry(entryId: string): Promise<void> {
  return invokeTyped('delete_calendar_entry', { entryId });
}

/** Checks whether owned watch `unitId` is connected and declares `FIT_TYPE_7` schedule support. */
export function watchScheduleSupport(unitId: number): Promise<WatchScheduleSupport> {
  return invokeTyped('watch_schedule_support', { unitId });
}

/**
 * Reads `GARMIN/SCHEDULE/SCHEDULE.FIT` from owned mounted watch `unitId` read-only.
 * Returns `null` when the watch has no schedule file (0 bytes returned by Rust).
 */
export async function readWatchSchedule(unitId: number): Promise<Uint8Array | null> {
  const raw = await invokeTyped<ArrayBuffer | Uint8Array>('read_watch_schedule', { unitId });
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  return bytes.byteLength === 0 ? null : bytes;
}

/** Writes workout and `FIT_TYPE_7` schedule `.FIT` files to `GARMIN/NEWFILES` in one batch. */
export function syncTrainingCalendarToWatch(
  unitId: number,
  files: ScheduleSyncFileInput[],
): Promise<WriteOutcome> {
  return invokeTyped('sync_training_calendar_to_watch', {
    unitId,
    files: files.map(({ name, bytes }) => ({ name, bytes: Array.from(bytes) })),
  });
}

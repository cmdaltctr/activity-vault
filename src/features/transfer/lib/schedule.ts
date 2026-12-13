// Garmin FIT_TYPE_7 schedule codec, UTC date conversion, and watch-merge helpers (D2, D3, D4).
import { Decoder, Encoder, Profile, Stream, Utils } from '@garmin/fitsdk';

import {
  validateFitIdentity,
  WORKOUT_MANUFACTURER,
  WORKOUT_PRODUCT,
  type WorkoutFitIdentity,
  type WorkoutInput,
} from './workout';

export const MAX_WATCH_SCHEDULE_WORKOUTS = 20;

const FIT_EPOCH_UNIX_S = Utils.FIT_EPOCH_MS / 1000;
const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffff_ffff;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

type ScheduleEntryType = 'workout' | 'course';

export interface ScheduleFitEntry {
  manufacturer: string | number;
  product: number;
  serialNumber: number;
  timeCreated: number;
  completed: boolean;
  type: ScheduleEntryType;
  scheduledTime: number;
}

type DecodedScheduleResult =
  { ok: true; entries: ScheduleFitEntry[] } | { ok: false; reason: string };

export interface SchedulableWorkoutTemplate extends WorkoutInput {
  id: string;
  serialNumber: number;
  timeCreated: number;
}

export interface CalendarWorkoutAssignment {
  date: string;
  workoutId: string;
}

export interface ScheduleSyncPlan {
  workouts: SchedulableWorkoutTemplate[];
  localEntries: ScheduleFitEntry[];
  mergedEntries: ScheduleFitEntry[];
  /** Existing watch entries from other sources that the new schedule keeps. */
  preservedWatchEntries: number;
  /** Existing watch entries this app wrote (past, moved or deleted workouts) that it drops. */
  removedWatchEntries: number;
  exceedsWorkoutLimit: boolean;
}

function isUint16(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UINT16;
}

function isUint32(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UINT32;
}

function isValidManufacturer(value: unknown): value is string | number {
  return (typeof value === 'string' && value.length > 0) || isUint16(value);
}

/**
 * Converts a local calendar date (`YYYY-MM-DD`) to FIT-epoch local midnight seconds
 * using pure UTC calendar arithmetic so the Mac's time zone never shifts the day (D3).
 */
export function localDateToFitTimestamp(date: string): number {
  const match = ISO_DATE_RE.exec(date);
  if (match === null) {
    throw new Error(`Invalid date "${date}": expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day, 0, 0, 0);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${date}".`);
  }
  const fitSeconds = utcMs / 1000 - FIT_EPOCH_UNIX_S;
  if (!isUint32(fitSeconds)) {
    throw new Error(`Date "${date}" is outside the FIT timestamp range.`);
  }
  return fitSeconds;
}

/**
 * Converts FIT-epoch `localDateTime` seconds back to a `YYYY-MM-DD` calendar date
 * using pure UTC calendar arithmetic (D3).
 */
export function fitTimestampToLocalDate(fitSeconds: number): string {
  if (!isUint32(fitSeconds)) {
    throw new Error(`FIT timestamp must be an integer between 0 and ${String(MAX_UINT32)}.`);
  }
  const date = new Date((fitSeconds + FIT_EPOCH_UNIX_S) * 1000);
  const year = String(date.getUTCFullYear());
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function validateScheduleEntry(entry: ScheduleFitEntry): void {
  if (!isValidManufacturer(entry.manufacturer)) {
    throw new Error('Schedule manufacturer must be a non-empty string or uint16 integer.');
  }
  if (!isUint16(entry.product)) {
    throw new Error(`Schedule product must be an integer between 0 and ${String(MAX_UINT16)}.`);
  }
  if (!isUint32(entry.serialNumber)) {
    throw new Error(
      `Schedule serialNumber must be an integer between 0 and ${String(MAX_UINT32)}.`,
    );
  }
  if (!isUint32(entry.timeCreated)) {
    throw new Error(`Schedule timeCreated must be an integer between 0 and ${String(MAX_UINT32)}.`);
  }
  if (!isUint32(entry.scheduledTime)) {
    throw new Error(
      `Schedule scheduledTime must be an integer between 0 and ${String(MAX_UINT32)}.`,
    );
  }
}

function writeMesg(encoder: Encoder, mesgNum: number, fields: Record<string, unknown>): void {
  encoder.onMesg(mesgNum, fields);
}

/**
 * Encodes schedule entries into a Garmin `FIT_TYPE_7` (`schedules`) FIT file (D2, D4).
 */
export function encodeSchedule(
  entries: readonly ScheduleFitEntry[],
  options?: WorkoutFitIdentity,
): Uint8Array {
  validateFitIdentity(options);
  for (const entry of entries) {
    validateScheduleEntry(entry);
  }

  const encoder = new Encoder();
  const { MesgNum } = Profile;

  writeMesg(encoder, MesgNum.FILE_ID ?? 0, {
    type: 'schedules',
    manufacturer: WORKOUT_MANUFACTURER,
    product: WORKOUT_PRODUCT,
    serialNumber: options?.serialNumber ?? 1,
    timeCreated: options?.timeCreated ?? new Date(),
  });

  for (const entry of entries) {
    // FIT `bool` fields use base type uint8 (0 or 1); the SDK encoder rejects JS booleans.
    writeMesg(encoder, MesgNum.SCHEDULE ?? 28, {
      manufacturer: entry.manufacturer,
      product: entry.product,
      serialNumber: entry.serialNumber,
      timeCreated: entry.timeCreated,
      completed: entry.completed ? 1 : 0,
      type: entry.type,
      scheduledTime: entry.scheduledTime,
    });
  }

  return encoder.close();
}

function normaliseScheduleType(value: unknown): ScheduleEntryType | null {
  if (value === 'workout' || value === 'course') return value;
  return null;
}

function normaliseCompleted(value: unknown): boolean | null {
  if (value === undefined || value === 0) return false;
  if (value === 1) return true;
  return null;
}

function parseScheduleIdentity(
  raw: Record<string, unknown>,
): Pick<ScheduleFitEntry, 'manufacturer' | 'product' | 'serialNumber' | 'timeCreated'> | null {
  const manufacturer = raw.manufacturer;
  const product = raw.product ?? 0;
  const serialNumber = raw.serialNumber ?? 0;
  const timeCreated = raw.timeCreated;
  if (
    !isValidManufacturer(manufacturer) ||
    !isUint16(product) ||
    !isUint32(serialNumber) ||
    !isUint32(timeCreated)
  ) {
    return null;
  }
  return { manufacturer, product, serialNumber, timeCreated };
}

function parseScheduleEntry(raw: Record<string, unknown>): ScheduleFitEntry | null {
  const identity = parseScheduleIdentity(raw);
  const scheduledTime = raw.scheduledTime;
  const completed = normaliseCompleted(raw.completed);
  const type = normaliseScheduleType(raw.type);
  if (identity === null || !isUint32(scheduledTime) || completed === null || type === null) {
    return null;
  }
  return { ...identity, completed, type, scheduledTime };
}

/**
 * Decodes an existing watch `SCHEDULE.FIT` file without throwing on corrupt input (D4).
 * Returns `{ ok: true, entries: [] }` for a valid empty schedules file and `{ ok: false, reason }`
 * for non-FIT, corrupt, wrong-type, or unreadable files so the UI can warn before overwriting.
 */
export function decodeSchedule(bytes: Uint8Array): DecodedScheduleResult {
  const stream = Stream.fromByteArray(bytes);
  if (!Decoder.isFIT(stream)) {
    return { ok: false, reason: 'The watch schedule file is not a valid FIT file.' };
  }
  const decoder = new Decoder(stream);
  if (!decoder.checkIntegrity()) {
    return {
      ok: false,
      reason: 'The watch schedule file failed its integrity check: it is incomplete or corrupt.',
    };
  }

  let result;
  try {
    result = decoder.read({ convertDateTimesToDates: false });
  } catch {
    return { ok: false, reason: 'The watch schedule file could not be read.' };
  }

  const [firstError] = result.errors;
  if (firstError !== undefined) {
    return {
      ok: false,
      reason: `The watch schedule file could not be read: ${firstError.message}`,
    };
  }

  const messages = result.messages as unknown as {
    fileIdMesgs?: Array<Record<string, unknown>>;
    scheduleMesgs?: Array<Record<string, unknown>>;
  };
  if (messages.fileIdMesgs?.[0]?.type !== 'schedules') {
    return { ok: false, reason: 'The watch file is not a FIT schedules file.' };
  }

  const entries: ScheduleFitEntry[] = [];
  for (const raw of messages.scheduleMesgs ?? []) {
    const parsed = parseScheduleEntry(raw);
    if (parsed === null) {
      return {
        ok: false,
        reason: 'The watch schedule file contains an unreadable schedule entry.',
      };
    }
    entries.push(parsed);
  }
  return { ok: true, entries };
}

function scheduleKey(entry: ScheduleFitEntry): string {
  return `${String(entry.serialNumber)}:${String(entry.timeCreated)}:${String(entry.scheduledTime)}`;
}

/**
 * Whether this profile wrote `entry`: it carries this app's workout identity and the serial of
 * one of the profile's saved or deleted templates. The serial alone is not enough, because other
 * sources choose their own serials; the identity alone is not enough, because another profile or
 * Mac running this app writes the same identity for its own workouts.
 */
function isOwnedEntry(entry: ScheduleFitEntry, ownedSerialNumbers: ReadonlySet<number>): boolean {
  return (
    entry.manufacturer === WORKOUT_MANUFACTURER &&
    entry.product === WORKOUT_PRODUCT &&
    ownedSerialNumbers.has(entry.serialNumber)
  );
}

/**
 * Combines local profile schedule entries with non-conflicting external watch entries (D4).
 * When `ownedSerialNumbers` is given, drops the watch entries this profile wrote for those
 * serials (see `isOwnedEntry`), so past, moved and deleted workouts are removed while entries
 * from other sources remain.
 */
export function mergeSchedules(
  localEntries: readonly ScheduleFitEntry[],
  existingWatchEntries: readonly ScheduleFitEntry[],
  ownedSerialNumbers: ReadonlySet<number> = new Set(),
): ScheduleFitEntry[] {
  const deduped = new Map<string, ScheduleFitEntry>();
  for (const entry of localEntries) {
    const key = scheduleKey(entry);
    if (!deduped.has(key)) {
      deduped.set(key, entry);
    }
  }
  for (const entry of existingWatchEntries) {
    if (isOwnedEntry(entry, ownedSerialNumbers)) continue;
    const key = scheduleKey(entry);
    if (!deduped.has(key)) {
      deduped.set(key, entry);
    }
  }
  return Array.from(deduped.values()).sort(
    (a, b) =>
      a.scheduledTime - b.scheduledTime ||
      a.serialNumber - b.serialNumber ||
      a.timeCreated - b.timeCreated,
  );
}

/** How many existing watch entries the merged schedule keeps, and how many owned ones it drops. */
function countWatchChanges(
  localEntries: readonly ScheduleFitEntry[],
  mergedEntries: readonly ScheduleFitEntry[],
  existingWatchEntries: readonly ScheduleFitEntry[],
  ownedSerialNumbers: ReadonlySet<number>,
): Pick<ScheduleSyncPlan, 'preservedWatchEntries' | 'removedWatchEntries'> {
  const localKeys = new Set(localEntries.map(scheduleKey));
  const isNotLocal = (entry: ScheduleFitEntry) => !localKeys.has(scheduleKey(entry));
  return {
    preservedWatchEntries: mergedEntries.filter(isNotLocal).length,
    removedWatchEntries: existingWatchEntries.filter(
      (entry) => isOwnedEntry(entry, ownedSerialNumbers) && isNotLocal(entry),
    ).length,
  };
}

/**
 * Pairs upcoming (`>= fromDate`) calendar assignments with their workout templates, merges with
 * existing watch schedule entries, and flags when distinct workouts exceed the watch limit.
 * Existing watch entries this profile wrote, for saved templates or for the
 * `deletedSerialNumbers` of deleted ones, are replaced; all other entries are kept.
 */
export function planScheduleSync(params: {
  templates: readonly SchedulableWorkoutTemplate[];
  assignments: readonly CalendarWorkoutAssignment[];
  fromDate: string;
  existingWatchEntries?: readonly ScheduleFitEntry[];
  deletedSerialNumbers?: readonly number[];
}): ScheduleSyncPlan {
  const fromTs = localDateToFitTimestamp(params.fromDate);
  const byId = new Map<string, SchedulableWorkoutTemplate>();
  const ownedSerialNumbers = new Set<number>(params.deletedSerialNumbers);
  for (const template of params.templates) {
    byId.set(template.id, template);
    ownedSerialNumbers.add(template.serialNumber);
  }

  const localEntries: ScheduleFitEntry[] = [];
  const workouts: SchedulableWorkoutTemplate[] = [];
  const seenWorkouts = new Set<string>();

  for (const assignment of params.assignments) {
    const template = byId.get(assignment.workoutId);
    if (template === undefined) continue;
    const scheduledTime = localDateToFitTimestamp(assignment.date);
    if (scheduledTime < fromTs) continue;

    localEntries.push({
      manufacturer: WORKOUT_MANUFACTURER,
      product: WORKOUT_PRODUCT,
      serialNumber: template.serialNumber,
      timeCreated: template.timeCreated,
      completed: false,
      type: 'workout',
      scheduledTime,
    });
    if (!seenWorkouts.has(template.id)) {
      seenWorkouts.add(template.id);
      workouts.push(template);
    }
  }

  const existingWatchEntries = params.existingWatchEntries ?? [];
  const mergedEntries = mergeSchedules(localEntries, existingWatchEntries, ownedSerialNumbers);

  return {
    workouts,
    localEntries,
    mergedEntries,
    ...countWatchChanges(localEntries, mergedEntries, existingWatchEntries, ownedSerialNumbers),
    exceedsWorkoutLimit: workouts.length > MAX_WATCH_SCHEDULE_WORKOUTS,
  };
}

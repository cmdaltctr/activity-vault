// Structured workout FIT encoder (ADR-019, design D2, TDR-017).
// The Garmin Encoder ignores FIT sub-field names, so raw `durationValue` and `targetValue`
// / `customTargetValue*` integers are passed directly and verified by round-trip decode.
import { Encoder, Profile } from '@garmin/fitsdk';

import { validateWatchName } from './name';

export const MAX_WORKOUT_STEPS = 20;
export const WORKOUT_MANUFACTURER = 'garmin' as const;
export const WORKOUT_PRODUCT = 1;

const MAX_UINT32 = 0xffff_ffff;

export interface WorkoutFitIdentity {
  serialNumber?: number;
  timeCreated?: number;
}

/** Validates optional FIT `file_id` identity fields (`serialNumber` 1..=0xFFFFFFFF, `timeCreated` 0..=0xFFFFFFFF). */
export function validateFitIdentity(identity?: WorkoutFitIdentity): void {
  if (identity === undefined) return;
  if (
    identity.serialNumber !== undefined &&
    (!Number.isInteger(identity.serialNumber) ||
      identity.serialNumber < 1 ||
      identity.serialNumber > MAX_UINT32)
  ) {
    throw new Error(`FIT serialNumber must be an integer between 1 and ${String(MAX_UINT32)}.`);
  }
  if (
    identity.timeCreated !== undefined &&
    (!Number.isInteger(identity.timeCreated) ||
      identity.timeCreated < 0 ||
      identity.timeCreated > MAX_UINT32)
  ) {
    throw new Error(`FIT timeCreated must be an integer between 0 and ${String(MAX_UINT32)}.`);
  }
}

// Shared workout model (ADR-019, design D1). `vault-core` `calendar/model.rs` has the same shape.

/** Garmin Connect step type; written as FIT `intensity`. */
export type WorkoutStepType = 'warmup' | 'active' | 'recovery' | 'rest' | 'cooldown' | 'other';

/** How a step ends. `open` is Lap Button Press. */
export type WorkoutDuration =
  | { kind: 'time'; seconds: number }
  | { kind: 'distance'; metres: number }
  | { kind: 'open' }
  | { kind: 'calories'; kcal: number }
  | { kind: 'heart_rate_above'; bpm: number }
  | { kind: 'heart_rate_below'; bpm: number };

/** Intensity target. `heart_rate` is Custom Heart Rate; `cadence` is spm or rpm as entered. */
export type WorkoutTarget =
  | { kind: 'open' }
  | { kind: 'pace'; fastSecondsPerKm: number; slowSecondsPerKm: number }
  | { kind: 'cadence'; low: number; high: number }
  | { kind: 'heart_rate_zone'; zone: number }
  | { kind: 'heart_rate'; lowBpm: number; highBpm: number };

export interface WorkoutStep {
  stepType: WorkoutStepType;
  notes: string;
  duration: WorkoutDuration;
  target: WorkoutTarget;
}

/** A step, or a repeat of one or more steps (never nested). */
export type WorkoutBlock =
  ({ kind: 'step' } & WorkoutStep) | { kind: 'repeat'; repeatCount: number; steps: WorkoutStep[] };

export type WorkoutSport = 'running' | 'cycling' | 'walking' | 'hiking' | 'swimming' | 'generic';

const WORKOUT_SPORT_SET = new Set<WorkoutSport>([
  'running',
  'cycling',
  'walking',
  'hiking',
  'swimming',
  'generic',
]);

/** Coerces a stored sport key into a valid FIT [`WorkoutSport`], defaulting to `'generic'`. */
export function toWorkoutSport(sport: string): WorkoutSport {
  return WORKOUT_SPORT_SET.has(sport as WorkoutSport) ? (sport as WorkoutSport) : 'generic';
}

export interface WorkoutInput {
  name: string;
  sport: WorkoutSport;
  notes: string;
  blocks: WorkoutBlock[];
}

/** A saved template as builder input. Structural, so the `SavedWorkoutTemplate` binding fits. */
export function templateToInput(template: {
  name: string;
  sport: string;
  notes: string;
  blocks: WorkoutBlock[];
}): WorkoutInput {
  return {
    name: template.name,
    sport: toWorkoutSport(template.sport),
    notes: template.notes,
    blocks: template.blocks,
  };
}

export const MAX_STEP_NOTES_CHARS = 200;
export const MAX_WORKOUT_NOTES_CHARS = 512;
export const MAX_REPEAT_COUNT = 99;

/** Total FIT `workout_step` messages: a step is 1, a repeat is its steps plus its repeat step. */
export function countWorkoutSteps(blocks: WorkoutBlock[]): number {
  let count = 0;
  for (const block of blocks) {
    count += block.kind === 'repeat' ? block.steps.length + 1 : 1;
  }
  return count;
}

const STEP_LABELS: Record<Exclude<WorkoutStepType, 'active'>, string> = {
  warmup: 'Warm up',
  recovery: 'Recover',
  rest: 'Rest',
  cooldown: 'Cool down',
  other: 'Other',
};

const ACTIVE_LABELS: Record<WorkoutSport, string> = {
  running: 'Run',
  cycling: 'Bike',
  walking: 'Walk',
  hiking: 'Hike',
  swimming: 'Swim',
  generic: 'Active',
};

/** The Garmin Connect name of a step type; the active step is named after the sport. */
export function stepTypeLabel(stepType: WorkoutStepType, sport: WorkoutSport): string {
  return stepType === 'active' ? ACTIVE_LABELS[sport] : STEP_LABELS[stepType];
}

/** FIT heart rate in bpm is offset by 100; 0 to 100 means percent of maximum (TDR-017). */
const HR_OFFSET = 100;
/** A FIT string field holds 255 bytes including its terminator. */
const MAX_FIT_STRING_BYTES = 254;
const utf8 = new TextEncoder();

/** Cuts text to at most 254 UTF-8 bytes without splitting a character. */
function fitString(text: string): string {
  let bytes = 0;
  let cut = '';
  for (const char of text) {
    bytes += utf8.encode(char).length;
    if (bytes > MAX_FIT_STRING_BYTES) break;
    cut += char;
  }
  return cut;
}

function checkWhole(value: number, min: number, max: number, message: string): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(message);
}

/** Checks `min <= low <= high <= max`, all whole numbers. */
function checkRange(low: number, high: number, min: number, max: number, message: string): void {
  checkWhole(low, min, max, message);
  checkWhole(high, low, max, message);
}

function checkNotes(notes: string, max: number, message: string): void {
  // Counts Unicode code points, as Rust `chars().count()` does.
  if (Array.from(notes).length > max) throw new Error(message);
}

interface DurationFields {
  durationType: string;
  durationValue: number;
}

interface TargetFields {
  targetType: string;
  targetValue: number;
  customTargetValueLow?: number;
  customTargetValueHigh?: number;
}

function hrDuration(durationType: string, bpm: number, where: string): DurationFields {
  checkWhole(bpm, 40, 240, `${where} heart rate must be a whole number from 40 to 240 bpm.`);
  return { durationType, durationValue: bpm + HR_OFFSET };
}

function durationFields(duration: WorkoutDuration, where: string): DurationFields {
  switch (duration.kind) {
    case 'time':
      checkWhole(
        duration.seconds,
        1,
        86_400,
        `${where} time must be a whole number from 1 to 86400 seconds.`,
      );
      return { durationType: 'time', durationValue: duration.seconds * 1000 };
    case 'distance':
      checkWhole(
        duration.metres,
        1,
        1_000_000,
        `${where} distance must be a whole number from 1 to 1000000 metres.`,
      );
      return { durationType: 'distance', durationValue: duration.metres * 100 };
    case 'open':
      return { durationType: 'open', durationValue: 0 };
    case 'calories':
      checkWhole(
        duration.kcal,
        1,
        9_999,
        `${where} calories must be a whole number from 1 to 9999 kcal.`,
      );
      return { durationType: 'calories', durationValue: duration.kcal };
    case 'heart_rate_above':
      return hrDuration('hrGreaterThan', duration.bpm, where);
    case 'heart_rate_below':
      return hrDuration('hrLessThan', duration.bpm, where);
  }
}

function targetFields(target: WorkoutTarget, where: string): TargetFields {
  switch (target.kind) {
    case 'open':
      return { targetType: 'open', targetValue: 0 };
    case 'pace': {
      const fast = target.fastSecondsPerKm;
      const slow = target.slowSecondsPerKm;
      checkRange(
        fast,
        slow,
        60,
        3_600,
        `${where} pace must be whole seconds per km from 60 to 3600, the fast pace first.`,
      );
      // Speed in mm/s: the slow pace gives the low speed.
      return {
        targetType: 'speed',
        targetValue: 0,
        customTargetValueLow: Math.round(1_000_000 / slow),
        customTargetValueHigh: Math.round(1_000_000 / fast),
      };
    }
    case 'cadence':
      checkRange(
        target.low,
        target.high,
        1,
        300,
        `${where} cadence must be whole numbers from 1 to 300, low first.`,
      );
      return {
        targetType: 'cadence',
        targetValue: 0,
        customTargetValueLow: target.low,
        customTargetValueHigh: target.high,
      };
    case 'heart_rate_zone':
      checkWhole(target.zone, 1, 5, `${where} heart rate zone must be 1 to 5.`);
      return { targetType: 'heartRate', targetValue: target.zone };
    case 'heart_rate':
      checkRange(
        target.lowBpm,
        target.highBpm,
        40,
        240,
        `${where} heart rate target must be whole bpm from 40 to 240, low first.`,
      );
      return {
        targetType: 'heartRate',
        targetValue: 0,
        customTargetValueLow: target.lowBpm + HR_OFFSET,
        customTargetValueHigh: target.highBpm + HR_OFFSET,
      };
  }
}

type StepFields = DurationFields &
  TargetFields & { wktStepName?: string; notes?: string; intensity?: WorkoutStepType };

function stepFields(step: WorkoutStep, sport: WorkoutSport, where: string): StepFields {
  checkNotes(
    step.notes,
    MAX_STEP_NOTES_CHARS,
    `${where} notes must be at most ${String(MAX_STEP_NOTES_CHARS)} characters.`,
  );
  const notes = fitString(step.notes);
  return {
    wktStepName: stepTypeLabel(step.stepType, sport),
    ...(notes === '' ? {} : { notes }),
    intensity: step.stepType,
    ...durationFields(step.duration, where),
    ...targetFields(step.target, where),
  };
}

/** Flattens blocks into FIT steps: a repeat is its steps, then a step that loops back. */
function expandBlocks(blocks: WorkoutBlock[], sport: WorkoutSport): StepFields[] {
  const steps: StepFields[] = [];
  blocks.forEach((block, index) => {
    const where = `Step ${String(index + 1)}`;
    if (block.kind === 'step') {
      steps.push(stepFields(block, sport, where));
      return;
    }
    checkWhole(
      block.repeatCount,
      1,
      MAX_REPEAT_COUNT,
      `${where} repeat count must be a whole number from 1 to ${String(MAX_REPEAT_COUNT)}.`,
    );
    if (block.steps.length === 0) throw new Error(`${where} repeat needs at least one step.`);
    const first = steps.length;
    block.steps.forEach((child, childIndex) => {
      steps.push(stepFields(child, sport, `${where}.${String(childIndex + 1)}`));
    });
    steps.push({
      durationType: 'repeatUntilStepsCmplt',
      durationValue: first,
      targetType: 'open',
      targetValue: block.repeatCount,
    });
  });
  return steps;
}

function writeMesg(encoder: Encoder, mesgNum: number, fields: Record<string, unknown>): void {
  encoder.onMesg(mesgNum, fields);
}

/**
 * Encodes a structured workout into a Garmin workout FIT file (type 5, design D2).
 * Throws a plain-English error when a value is outside the design D1 bounds.
 */
export function encodeWorkout(input: WorkoutInput, identity?: WorkoutFitIdentity): Uint8Array {
  const checked = validateWatchName(input.name);
  if (!checked.ok) throw new Error(checked.reason);
  if (input.blocks.length === 0) {
    throw new Error('Add at least one workout step before sending.');
  }
  const stepCount = countWorkoutSteps(input.blocks);
  if (stepCount > MAX_WORKOUT_STEPS) {
    throw new Error(`A workout has at most ${String(MAX_WORKOUT_STEPS)} steps.`);
  }
  validateFitIdentity(identity);
  checkNotes(
    input.notes,
    MAX_WORKOUT_NOTES_CHARS,
    `Workout notes must be at most ${String(MAX_WORKOUT_NOTES_CHARS)} characters.`,
  );

  const steps = expandBlocks(input.blocks, input.sport);
  const description = fitString(input.notes);
  const encoder = new Encoder();
  const { MesgNum } = Profile;

  writeMesg(encoder, MesgNum.FILE_ID ?? 0, {
    type: 'workout',
    manufacturer: WORKOUT_MANUFACTURER,
    product: WORKOUT_PRODUCT,
    serialNumber: identity?.serialNumber ?? 1,
    timeCreated: identity?.timeCreated ?? new Date(),
  });

  writeMesg(encoder, MesgNum.WORKOUT ?? 26, {
    sport: input.sport,
    wktName: checked.value,
    ...(description === '' ? {} : { wktDescription: description }),
    numValidSteps: steps.length,
  });

  steps.forEach((step, messageIndex) => {
    writeMesg(encoder, MesgNum.WORKOUT_STEP ?? 27, { messageIndex, ...step });
  });

  return encoder.close();
}

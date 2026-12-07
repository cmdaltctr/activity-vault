// Structured workout FIT encoder (task 5.2, design D3).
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

export type WorkoutDuration =
  { kind: 'time'; seconds: number } | { kind: 'distance'; metres: number } | { kind: 'open' };

export type WorkoutTarget =
  | { kind: 'open' }
  | { kind: 'heart_rate'; lowBpm: number; highBpm: number }
  | { kind: 'pace'; fastSecondsPerKm: number; slowSecondsPerKm: number };

export type WorkoutBlock =
  | {
      kind: 'step';
      label: string;
      intensity: 'warmup' | 'active' | 'rest' | 'cooldown';
      duration: WorkoutDuration;
      target: WorkoutTarget;
    }
  | {
      kind: 'repeat';
      repeatCount: number;
      work: {
        duration: WorkoutDuration;
        target: WorkoutTarget;
      };
      rest: {
        duration: WorkoutDuration;
        target: WorkoutTarget;
      };
    };

export interface WorkoutInput {
  name: string;
  sport: 'running' | 'cycling' | 'walking' | 'hiking' | 'swimming' | 'generic';
  blocks: WorkoutBlock[];
}

/** Total FIT `workout_step` messages, counting repeat wrapper steps (each repeat block = 3). */
export function countWorkoutSteps(blocks: WorkoutBlock[]): number {
  let count = 0;
  for (const block of blocks) {
    count += block.kind === 'repeat' ? 3 : 1;
  }
  return count;
}

function durationFields(duration: WorkoutDuration): {
  durationType: string;
  durationValue: number;
} {
  switch (duration.kind) {
    case 'time': {
      const secs = Math.max(1, Math.round(duration.seconds));
      return { durationType: 'time', durationValue: secs * 1000 };
    }
    case 'distance': {
      const metres = Math.max(1, Math.round(duration.metres));
      return { durationType: 'distance', durationValue: metres * 100 };
    }
    case 'open':
      return { durationType: 'open', durationValue: 0 };
  }
}

function targetFields(target: WorkoutTarget): {
  targetType: string;
  targetValue: number;
  customTargetValueLow?: number;
  customTargetValueHigh?: number;
} {
  switch (target.kind) {
    case 'open':
      return { targetType: 'open', targetValue: 0 };
    case 'heart_rate': {
      const low = Math.max(40, Math.min(240, Math.round(target.lowBpm)));
      const high = Math.max(low, Math.min(240, Math.round(target.highBpm)));
      // Garmin FIT HR zone offset is +100 bpm.
      return {
        targetType: 'heartRate',
        targetValue: 0,
        customTargetValueLow: low + 100,
        customTargetValueHigh: high + 100,
      };
    }
    case 'pace': {
      const fastSec = Math.max(60, Math.round(target.fastSecondsPerKm));
      const slowSec = Math.max(fastSec, Math.round(target.slowSecondsPerKm));
      // Speed in mm/s (`m/s * 1000`): slower seconds/km = lower speed, faster seconds/km = higher speed.
      const lowSpeed = Math.max(1, Math.round((1000 / slowSec) * 1000));
      const highSpeed = Math.max(lowSpeed, Math.round((1000 / fastSec) * 1000));
      return {
        targetType: 'speed',
        targetValue: 0,
        customTargetValueLow: lowSpeed,
        customTargetValueHigh: highSpeed,
      };
    }
  }
}

interface FlatStep {
  messageIndex: number;
  wktStepName?: string;
  intensity?: string;
  durationType: string;
  durationValue: number;
  targetType: string;
  targetValue: number;
  customTargetValueLow?: number;
  customTargetValueHigh?: number;
}

function expandBlocks(blocks: WorkoutBlock[]): FlatStep[] {
  const steps: FlatStep[] = [];
  for (const block of blocks) {
    if (block.kind === 'step') {
      const label = block.label.trim();
      steps.push({
        messageIndex: steps.length,
        ...(label.length > 0 ? { wktStepName: label.slice(0, 15) } : {}),
        intensity: block.intensity,
        ...durationFields(block.duration),
        ...targetFields(block.target),
      });
      continue;
    }
    const startIdx = steps.length;
    steps.push({
      messageIndex: startIdx,
      intensity: 'active',
      ...durationFields(block.work.duration),
      ...targetFields(block.work.target),
    });
    steps.push({
      messageIndex: startIdx + 1,
      intensity: 'rest',
      ...durationFields(block.rest.duration),
      ...targetFields(block.rest.target),
    });
    steps.push({
      messageIndex: startIdx + 2,
      durationType: 'repeatUntilStepsCmplt',
      durationValue: startIdx,
      targetType: 'open',
      targetValue: Math.max(1, Math.round(block.repeatCount)),
    });
  }
  return steps;
}

function writeMesg(encoder: Encoder, mesgNum: number, fields: Record<string, unknown>): void {
  encoder.onMesg(mesgNum, fields);
}

/**
 * Encodes a structured workout into a Garmin workout FIT file (type 5, D3).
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

  const steps = expandBlocks(input.blocks);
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
    numValidSteps: steps.length,
  });

  for (const step of steps) {
    writeMesg(encoder, MesgNum.WORKOUT_STEP ?? 27, { ...step });
  }

  return encoder.close();
}

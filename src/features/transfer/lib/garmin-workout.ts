// Turns a sanitised Garmin Connect workout (ADR-017) into the shared workout model (ADR-019,
// design D6), so the owner can edit it and send it through the usual NEWFILES path (ADR-011).
// Every step, repeat child and supported end condition and target is kept; each part that
// cannot be kept is named in a plain-English warning.
import type { GarminWorkoutStep } from '../../../ipc/bindings/GarminWorkoutStep';
import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { MAX_WATCH_NAME_CHARS } from './name';
import {
  countWorkoutSteps,
  MAX_REPEAT_COUNT,
  MAX_WORKOUT_NOTES_CHARS,
  MAX_WORKOUT_STEPS,
  type WorkoutBlock,
  type WorkoutDuration,
  type WorkoutInput,
  type WorkoutSport,
  type WorkoutStep,
  type WorkoutStepType,
  type WorkoutTarget,
} from './workout';

/** The workout for the editor, and what could not be kept. */
interface GarminWorkoutConversion {
  input: WorkoutInput;
  warnings: string[];
}

const OPEN = { kind: 'open' } as const;
const DEFAULT_NAME = 'Workout';

const SPORT_WORDS: ReadonlyArray<[string, WorkoutSport]> = [
  ['run', 'running'],
  ['cycl', 'cycling'],
  ['bik', 'cycling'],
  ['swim', 'swimming'],
  ['walk', 'walking'],
  ['hik', 'hiking'],
];

/** Garmin step type keys that name a step type of their own; any other key is active. */
const STEP_TYPES = new Map<string | null, WorkoutStepType>([
  ['warmup', 'warmup'],
  ['recovery', 'recovery'],
  ['rest', 'rest'],
  ['cooldown', 'cooldown'],
  ['other', 'other'],
]);

/** End conditions with a value, their largest value (design D1) and their duration. */
const MEASURED = new Map<string, { max: number; build: (value: number) => WorkoutDuration }>([
  ['time', { max: 86_400, build: (seconds) => ({ kind: 'time', seconds }) }],
  ['distance', { max: 1_000_000, build: (metres) => ({ kind: 'distance', metres }) }],
  ['calories', { max: 9_999, build: (kcal) => ({ kind: 'calories', kcal }) }],
]);

/** A missing value becomes NaN, which fails every range check below. */
function orNaN(value: number | null): number {
  return value ?? Number.NaN;
}

/** Rounds a value, or gives null when it is outside `min..=max` (or NaN). */
function whole(value: number, min: number, max: number): number | null {
  const rounded = Math.round(value);
  return rounded >= min && rounded <= max ? rounded : null;
}

/** Orders two values low first and rounds both, or gives null when either is unusable. */
function ordered(a: number, b: number, min: number, max: number) {
  const low = whole(Math.min(a, b), min, max);
  const high = whole(Math.max(a, b), min, max);
  return low === null || high === null ? null : { low, high };
}

type TargetBuilder = (a: number, b: number) => WorkoutTarget | null;

/** Targets the editor keeps. Garmin keeps pace as speed in m/s: the higher speed is faster. */
const TARGETS = new Map<string, TargetBuilder>([
  [
    'pace.zone',
    (a, b) => {
      const pace = ordered(1000 / a, 1000 / b, 60, 3_600);
      return pace && { kind: 'pace', fastSecondsPerKm: pace.low, slowSecondsPerKm: pace.high };
    },
  ],
  [
    'cadence',
    (a, b) => {
      const range = ordered(a, b, 1, 300);
      return range && { kind: 'cadence', low: range.low, high: range.high };
    },
  ],
  [
    // The import keeps the zone's bpm values, not its number, so it becomes custom heart rate.
    'heart.rate.zone',
    (a, b) => {
      const range = ordered(a, b, 40, 240);
      return range && { kind: 'heart_rate', lowBpm: range.low, highBpm: range.high };
    },
  ],
]);

function spaced(key: string): string {
  return key.replaceAll('.', ' ');
}

function duration(step: GarminWorkoutStep, where: string, warnings: string[]): WorkoutDuration {
  const key = step.endCondition;
  if (key === null || key === 'lap.button') return OPEN;
  const lap = (reason: string): WorkoutDuration => {
    warnings.push(`${where} ${reason}, so it now ends when you press Lap.`);
    return OPEN;
  };
  if (key === 'heart.rate') {
    return lap('ends on a heart rate, but the import did not keep whether it is above or below');
  }
  const measured = MEASURED.get(key);
  if (measured === undefined) return lap(`ends on ${spaced(key)}, which the editor cannot keep`);
  const value = whole(orNaN(step.endValue), 1, measured.max);
  if (value === null) return lap(`ends on ${spaced(key)} without a usable value`);
  return measured.build(value);
}

function target(step: GarminWorkoutStep, where: string, warnings: string[]): WorkoutTarget {
  const key = step.targetType;
  if (key === null || key === 'no.target') return OPEN;
  const build = TARGETS.get(key);
  const reason =
    build === undefined ? ', which the editor cannot keep,' : ' without usable values,';
  const kept = build?.(orNaN(step.targetLow), orNaN(step.targetHigh)) ?? null;
  if (kept !== null) return kept;
  warnings.push(`${where} has a ${spaced(key)} target${reason} so it now has no target.`);
  return OPEN;
}

function convertStep(step: GarminWorkoutStep, where: string, warnings: string[]): WorkoutStep {
  return {
    stepType: STEP_TYPES.get(step.stepType) ?? 'active',
    notes: '',
    duration: duration(step, where, warnings),
    target: target(step, where, warnings),
  };
}

/** The steps inside a repeat, in order; a repeat inside it is flattened. */
function repeatChildren(repeat: GarminWorkoutStep, where: string, warnings: string[]) {
  const children: WorkoutStep[] = [];
  repeat.steps.forEach((child, index) => {
    const at = `${where}.${String(index + 1)}`;
    if (child.kind === 'repeat') {
      warnings.push(
        `${at} is a repeat inside a repeat, which the editor cannot keep, so its steps were added once.`,
      );
      children.push(...repeatChildren(child, at, warnings));
      return;
    }
    children.push(convertStep(child, at, warnings));
  });
  return children;
}

function repeatCount(step: GarminWorkoutStep, where: string, warnings: string[]): number {
  const fromEnd = step.endCondition === 'iterations' ? step.endValue : null;
  const count = Math.round(step.iterations ?? fromEnd ?? 0);
  if (count < 1) {
    warnings.push(`${where} does not say how many times it repeats, so it runs once.`);
    return 1;
  }
  if (count > MAX_REPEAT_COUNT) {
    const max = String(MAX_REPEAT_COUNT);
    warnings.push(
      `${where} repeats ${String(count)} times; a watch repeat runs at most ${max} times, so it now runs ${max} times.`,
    );
    return MAX_REPEAT_COUNT;
  }
  return count;
}

function convertBlocks(steps: GarminWorkoutStep[], warnings: string[]): WorkoutBlock[] {
  const blocks: WorkoutBlock[] = [];
  steps.forEach((step, index) => {
    const where = `Step ${String(index + 1)}`;
    if (step.kind === 'step') {
      blocks.push({ kind: 'step', ...convertStep(step, where, warnings) });
      return;
    }
    const children = repeatChildren(step, where, warnings);
    if (children.length === 0) {
      warnings.push(`${where} is a repeat with no steps, so it was left out.`);
      return;
    }
    blocks.push({
      kind: 'repeat',
      repeatCount: repeatCount(step, where, warnings),
      steps: children,
    });
  });
  return blocks;
}

function workoutNotes(description: string | null, warnings: string[]): string {
  const chars = Array.from(description ?? '');
  if (chars.length <= MAX_WORKOUT_NOTES_CHARS) return chars.join('');
  warnings.push(
    `The workout notes are longer than ${String(MAX_WORKOUT_NOTES_CHARS)} characters, so they were cut.`,
  );
  return chars.slice(0, MAX_WORKOUT_NOTES_CHARS).join('');
}

function watchName(raw: string, warnings: string[]): string {
  const ascii = raw
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = ascii.slice(0, MAX_WATCH_NAME_CHARS).trimEnd();
  const name = cut.length > 0 ? cut : DEFAULT_NAME;
  if (name !== raw.trim()) {
    warnings.push(
      `The name was changed to "${name}" to fit the watch (up to ${String(MAX_WATCH_NAME_CHARS)} plain characters).`,
    );
  }
  return name;
}

function watchSport(key: string | null, warnings: string[]): WorkoutSport {
  if (key === null) return 'generic';
  const lower = key.toLowerCase();
  const match = SPORT_WORDS.find(([word]) => lower.includes(word));
  if (match !== undefined) return match[1];
  if (lower !== 'other') {
    warnings.push(`The Garmin sport "${key}" is not in the editor, so it was set to Other sport.`);
  }
  return 'generic';
}

/** Converts one imported Garmin Connect workout into the shared workout model (design D6). */
export function convertGarminWorkout(row: ImportedWorkoutRow): GarminWorkoutConversion {
  const warnings: string[] = [];
  const name = watchName(row.name, warnings);
  const sport = watchSport(row.sport, warnings);
  const notes = workoutNotes(row.description, warnings);
  const blocks = convertBlocks(row.steps, warnings);
  if (blocks.length === 0) {
    warnings.push('This workout has no steps the editor can use.');
  }
  const stepCount = countWorkoutSteps(blocks);
  if (stepCount > MAX_WORKOUT_STEPS) {
    warnings.push(
      `This workout needs ${String(stepCount)} watch steps; a watch workout holds at most ${String(MAX_WORKOUT_STEPS)}. Remove steps before sending.`,
    );
  }
  return { input: { name, sport, notes, blocks }, warnings };
}

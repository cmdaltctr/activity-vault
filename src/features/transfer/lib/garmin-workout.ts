// Turns a sanitised Garmin Connect workout (task 5.4, ADR-017) into the workout builder's
// form, so the owner can check it and send it through the usual NEWFILES path (ADR-011).
// The builder holds one warm-up, interval blocks of work and rest, and one cool-down; every
// part of the Garmin workout that does not fit is named in a plain-English warning.
import type { GarminWorkoutStep } from '../../../ipc/bindings/GarminWorkoutStep';
import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { formatClock } from '../../../shared/lib/units';
import { MAX_WATCH_NAME_CHARS } from './name';
import { countWorkoutSteps, MAX_WORKOUT_STEPS, type WorkoutInput } from './workout';
import {
  buildWorkoutBlocks,
  createDefaultRepeat,
  type DurationDraft,
  type RepeatDraft,
  type WorkoutFormDraft,
  type WorkoutSport,
} from './workout-form';

/** The builder form for an imported workout, its blocks, and what could not be kept. */
interface GarminWorkoutConversion {
  draft: WorkoutFormDraft;
  input: WorkoutInput;
  warnings: string[];
}

const FALLBACK_MINUTES = 5;
const FALLBACK: DurationDraft = { mode: 'time', minutes: FALLBACK_MINUTES, metres: 1000 };
const ADDED_REST: DurationDraft = { mode: 'time', minutes: 1, metres: 200 };
const NO_TARGET = 'no.target';
const DEFAULT_NAME = 'Workout';

const SPORT_WORDS: ReadonlyArray<[string, WorkoutSport]> = [
  ['run', 'running'],
  ['cycl', 'cycling'],
  ['bik', 'cycling'],
  ['swim', 'swimming'],
  ['walk', 'walking'],
  ['hik', 'hiking'],
];

type Role = 'warmup' | 'cooldown' | 'rest' | 'work';
type TargetFields = Partial<
  Pick<RepeatDraft, 'targetMode' | 'hrLow' | 'hrHigh' | 'paceFastSecPerKm' | 'paceSlowSecPerKm'>
>;

function role(step: GarminWorkoutStep): Role {
  switch (step.stepType) {
    case 'warmup':
      return 'warmup';
    case 'cooldown':
      return 'cooldown';
    case 'rest':
    case 'recovery':
      return 'rest';
    default:
      return 'work';
  }
}

function hasTarget(step: GarminWorkoutStep): boolean {
  return step.targetType !== null && step.targetType !== NO_TARGET;
}

function duration(step: GarminWorkoutStep, where: string, warnings: string[]): DurationDraft {
  const value = step.endValue ?? 0;
  if (step.endCondition === 'time' && value > 0) {
    if (value % 60 !== 0) {
      warnings.push(
        `${where} lasts ${formatClock(value)}. The builder shows whole minutes, so editing it rounds the time.`,
      );
    }
    return { mode: 'time', minutes: value / 60, metres: FALLBACK.metres };
  }
  if (step.endCondition === 'distance' && value > 0) {
    return { mode: 'distance', minutes: FALLBACK_MINUTES, metres: Math.round(value) };
  }
  const reason =
    step.endCondition === 'lap.button'
      ? 'ends when you press Lap, which the builder cannot send,'
      : 'has no time or distance,';
  warnings.push(`${where} ${reason} so it was set to ${String(FALLBACK_MINUTES)} minutes.`);
  return FALLBACK;
}

/** A non-work step keeps its length; its target cannot be kept. */
function untargeted(step: GarminWorkoutStep, where: string, warnings: string[]): DurationDraft {
  const result = duration(step, where, warnings);
  if (hasTarget(step)) {
    warnings.push(
      `${where} has a target, but the builder keeps targets on work steps only, so it was dropped.`,
    );
  }
  return result;
}

function target(step: GarminWorkoutStep, where: string, warnings: string[]): TargetFields {
  if (!hasTarget(step)) return { targetMode: 'open' };
  const kind = String(step.targetType).replaceAll('.', ' ');
  const low = step.targetLow ?? 0;
  const high = step.targetHigh ?? 0;
  const hasRange = low > 0 && high > 0;
  if (step.targetType === 'heart.rate.zone') {
    if (hasRange) {
      return {
        targetMode: 'heart_rate',
        hrLow: Math.round(Math.min(low, high)),
        hrHigh: Math.round(Math.max(low, high)),
      };
    }
    warnings.push(`${where} has a ${kind} target without bpm values, so it now has no target.`);
    return { targetMode: 'open' };
  }
  if (step.targetType === 'pace.zone') {
    if (hasRange) {
      // Garmin keeps pace as speed in m/s: the higher speed is the faster pace.
      return {
        targetMode: 'pace',
        paceFastSecPerKm: Math.round(1000 / Math.max(low, high)),
        paceSlowSecPerKm: Math.round(1000 / Math.min(low, high)),
      };
    }
    warnings.push(`${where} has a ${kind} target without pace values, so it now has no target.`);
    return { targetMode: 'open' };
  }
  warnings.push(
    `${where} has a ${kind} target, which the builder cannot send, so it now has no target.`,
  );
  return { targetMode: 'open' };
}

function workRepeat(id: number, step: GarminWorkoutStep, where: string, warnings: string[]) {
  const repeat: RepeatDraft = {
    ...createDefaultRepeat(id),
    repeats: 1,
    workDuration: duration(step, where, warnings),
    restDuration: ADDED_REST,
  };
  return { ...repeat, ...target(step, where, warnings) };
}

function repeatCount(step: GarminWorkoutStep, where: string, warnings: string[]): number {
  const count = step.iterations ?? (step.endCondition === 'iterations' ? step.endValue : null) ?? 0;
  if (count < 1) {
    warnings.push(`${where} does not say how many times it repeats, so it runs once.`);
    return 1;
  }
  return Math.round(count);
}

function leftOut(count: number): string {
  return `${String(count)} ${count === 1 ? 'was' : 'were'} left out`;
}

function fromRepeat(
  id: number,
  step: GarminWorkoutStep,
  where: string,
  warnings: string[],
): RepeatDraft | null {
  if (step.steps.some((child) => child.kind === 'repeat')) {
    warnings.push(
      `${where} holds a repeat inside a repeat, which the builder cannot send, so the inner repeat was left out.`,
    );
  }
  const plain = step.steps.filter((child) => child.kind !== 'repeat');
  const work = plain.find((child) => role(child) !== 'rest');
  if (work === undefined) {
    warnings.push(`${where} has no work step, so it was left out.`);
    return null;
  }
  const rest = plain.find((child) => role(child) === 'rest');
  const kept = rest === undefined ? 1 : 2;
  if (plain.length > kept) {
    warnings.push(
      `${where} has ${String(plain.length)} steps inside; the builder keeps one work and one rest step, so ${leftOut(plain.length - kept)}.`,
    );
  }
  if (rest === undefined) {
    warnings.push(`${where} has no recovery step, so a 1-minute rest was added.`);
  }
  const repeats = repeatCount(step, where, warnings);
  const at = (child: GarminWorkoutStep) => `${where}.${String(step.steps.indexOf(child) + 1)}`;
  const draft = { ...workRepeat(id, work, at(work), warnings), repeats };
  if (rest !== undefined) draft.restDuration = untargeted(rest, at(rest), warnings);
  return draft;
}

type Body = Omit<WorkoutFormDraft, 'name' | 'sport'>;

/** Sets the warm-up, unless the builder already has one or a block came first. */
function addWarmup(body: Body, step: GarminWorkoutStep, where: string, warnings: string[]) {
  if (body.hasWarmup || body.repeats.length > 0) {
    warnings.push(
      `${where} is an extra warm-up; the builder has one warm-up at the start, so it was left out.`,
    );
    return;
  }
  body.hasWarmup = true;
  body.warmup = untargeted(step, where, warnings);
}

/** Sets the cool-down unless there already is one. Returns whether it was set. */
function addCooldown(
  body: Body,
  step: GarminWorkoutStep,
  where: string,
  warnings: string[],
): boolean {
  if (body.hasCooldown) {
    warnings.push(`${where} is an extra cool-down, so it was left out.`);
    return false;
  }
  body.hasCooldown = true;
  body.cooldown = untargeted(step, where, warnings);
  return true;
}

/** Walks the top-level steps into warm-up, interval blocks and cool-down. */
function walk(steps: GarminWorkoutStep[], warnings: string[]): Body {
  const body: Body = {
    hasWarmup: false,
    warmup: FALLBACK,
    repeats: [],
    hasCooldown: false,
    cooldown: FALLBACK,
  };
  // A plain work step waiting for the recovery step after it, and where the cool-down was.
  let waiting: { repeat: RepeatDraft; where: string } | null = null;
  let cooldownAt: string | null = null;
  let movedCooldown = false;

  const closeWaiting = () => {
    if (waiting === null) return;
    warnings.push(`${waiting.where} has no recovery after it, so a 1-minute rest was added.`);
    waiting = null;
  };
  const addBlock = (repeat: RepeatDraft | null) => {
    if (repeat === null) return;
    if (cooldownAt !== null && !movedCooldown) {
      movedCooldown = true;
      warnings.push(
        `The cool-down (${cooldownAt}) was moved to the end, because the builder keeps it last.`,
      );
    }
    body.repeats.push(repeat);
  };

  const takeRest = (step: GarminWorkoutStep, where: string) => {
    if (waiting === null) {
      warnings.push(`${where} is a rest with no work step before it, so it was left out.`);
      return;
    }
    waiting.repeat.restDuration = untargeted(step, where, warnings);
    waiting = null;
  };

  steps.forEach((step, index) => {
    const where = `Step ${String(index + 1)}`;
    const kind = step.kind === 'repeat' ? 'repeat' : role(step);
    if (kind === 'rest') {
      takeRest(step, where);
      return;
    }
    closeWaiting();
    const id = body.repeats.length + 1;
    if (kind === 'repeat') {
      addBlock(fromRepeat(id, step, where, warnings));
    } else if (kind === 'work') {
      const repeat = workRepeat(id, step, where, warnings);
      addBlock(repeat);
      waiting = { repeat, where };
    } else if (kind === 'warmup') {
      addWarmup(body, step, where, warnings);
    } else if (addCooldown(body, step, where, warnings)) {
      cooldownAt = where;
    }
  });
  closeWaiting();
  return body;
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
    warnings.push(`The Garmin sport "${key}" is not in the builder, so it was set to Other sport.`);
  }
  return 'generic';
}

/** Converts one imported Garmin Connect workout into the builder form and its blocks. */
export function convertGarminWorkout(row: ImportedWorkoutRow): GarminWorkoutConversion {
  const warnings: string[] = [];
  const name = watchName(row.name, warnings);
  const sport = watchSport(row.sport, warnings);
  const draft: WorkoutFormDraft = { name, sport, ...walk(row.steps, warnings) };
  const blocks = buildWorkoutBlocks(draft);
  if (blocks.length === 0) {
    warnings.push('This workout has no steps the builder can use.');
  }
  const stepCount = countWorkoutSteps(blocks);
  if (stepCount > MAX_WORKOUT_STEPS) {
    warnings.push(
      `This workout needs ${String(stepCount)} watch steps; a watch workout holds at most ${String(MAX_WORKOUT_STEPS)}. Remove blocks before sending.`,
    );
  }
  return { draft, input: { name, sport, blocks }, warnings };
}

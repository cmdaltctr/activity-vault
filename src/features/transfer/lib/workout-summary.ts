// Labels and estimates for the workout editor (design D5): step card summaries, workout
// totals and the overview bars. Pure: the step list and the overview read these.
import { formatClock, twoDecimals, whole } from '../../../shared/lib/units';
import {
  stepTypeLabel,
  type WorkoutBlock,
  type WorkoutDuration,
  type WorkoutSport,
  type WorkoutStep,
  type WorkoutStepType,
  type WorkoutTarget,
} from './workout';

/** Overview weight of a step with no estimated time (design D5). */
export const UNKNOWN_STEP_SECONDS = 300;

/** A colour key for `colourVar` (`src/shared/lib/sports.ts`): Garmin Connect's step colours. */
type StepColour = 'red' | 'blue' | 'cyan' | 'neutral' | 'green' | 'purple';

type BarHeight = 'tall' | 'medium' | 'short';

const STEP_COLOURS: Record<WorkoutStepType, StepColour> = {
  warmup: 'red',
  active: 'blue',
  recovery: 'cyan',
  rest: 'neutral',
  cooldown: 'green',
  other: 'purple',
};

const BAR_HEIGHTS: Record<WorkoutStepType, BarHeight> = {
  warmup: 'medium',
  active: 'tall',
  recovery: 'short',
  rest: 'short',
  cooldown: 'medium',
  other: 'tall',
};

/** Garmin's default names for heart-rate zones 1 to 5. */
const ZONE_NAMES = ['Warm Up', 'Easy', 'Aerobic', 'Threshold', 'Maximum'];

const STRIDE_SPORTS = new Set<WorkoutSport>(['running', 'walking', 'hiking']);

export function stepColour(stepType: WorkoutStepType): StepColour {
  return STEP_COLOURS[stepType];
}

function midPace(target: WorkoutTarget): number | null {
  return target.kind === 'pace' ? (target.fastSecondsPerKm + target.slowSecondsPerKm) / 2 : null;
}

/** Estimated time: a time step's own time, or a distance at the middle of its pace range. */
export function estimateSeconds(step: WorkoutStep): number | null {
  if (step.duration.kind === 'time') return step.duration.seconds;
  const pace = midPace(step.target);
  if (step.duration.kind !== 'distance' || pace === null) return null;
  return Math.round((step.duration.metres / 1000) * pace);
}

/** Estimated distance: a distance step's own distance, or a time at the middle of its pace range. */
export function estimateMetres(step: WorkoutStep): number | null {
  if (step.duration.kind === 'distance') return step.duration.metres;
  const pace = midPace(step.target);
  if (step.duration.kind !== 'time' || pace === null) return null;
  return Math.round((step.duration.seconds / pace) * 1000);
}

interface WorkoutEstimate {
  /** Sum of the known step times, or `null` when no step has one. */
  seconds: number | null;
  /** Sum of the known step distances, or `null` when no step has one. */
  metres: number | null;
  /** Some step has no estimated time, so `seconds` leaves it out. */
  isTimePartial: boolean;
  /** Some step has no estimated distance, so `metres` leaves it out. */
  isDistancePartial: boolean;
}

/** Each step as the watch runs it, with how many times it runs. */
function stepRuns(blocks: WorkoutBlock[]): Array<[WorkoutStep, number]> {
  return blocks.flatMap((block): Array<[WorkoutStep, number]> =>
    block.kind === 'repeat' ? block.steps.map((step) => [step, block.repeatCount]) : [[block, 1]],
  );
}

/** Adds `value x times` for every known value; notes whether any value was unknown. */
function sumKnown(values: Array<[number | null, number]>): [number | null, boolean] {
  const known = values.filter((pair): pair is [number, number] => pair[0] !== null);
  const sum =
    known.length === 0 ? null : known.reduce((acc, [value, times]) => acc + value * times, 0);
  return [sum, known.length < values.length];
}

/** Workout totals: repeat steps count once per repeat; unknown values are left out. */
export function workoutEstimate(blocks: WorkoutBlock[]): WorkoutEstimate {
  const runs = stepRuns(blocks);
  const [seconds, isTimePartial] = sumKnown(
    runs.map(([step, times]) => [estimateSeconds(step), times]),
  );
  const [metres, isDistancePartial] = sumKnown(
    runs.map(([step, times]) => [estimateMetres(step), times]),
  );
  return { seconds, metres, isTimePartial, isDistancePartial };
}

/** Distance as Garmin Connect shows it: "1.00 km" from 1 km, else "400 m". */
export function distanceText(metres: number): string {
  return metres >= 1000 ? `${twoDecimals.format(metres / 1000)} km` : `${whole.format(metres)} m`;
}

export interface SummaryItem {
  value: string;
  label: string;
}

export function durationSummary(duration: WorkoutDuration): SummaryItem {
  switch (duration.kind) {
    case 'time':
      return { value: formatClock(duration.seconds), label: 'Total Time' };
    case 'distance':
      return { value: distanceText(duration.metres), label: 'Total Distance' };
    case 'open':
      return { value: 'Lap Button Press', label: 'Duration' };
    case 'calories':
      return { value: `${whole.format(duration.kcal)} kcal`, label: 'Calories' };
    case 'heart_rate_above':
      return { value: `Above ${String(duration.bpm)} bpm`, label: 'Heart Rate' };
    case 'heart_rate_below':
      return { value: `Below ${String(duration.bpm)} bpm`, label: 'Heart Rate' };
  }
}

function paceText(target: { fastSecondsPerKm: number; slowSecondsPerKm: number }): string {
  const mid = (target.fastSecondsPerKm + target.slowSecondsPerKm) / 2;
  const range = `${formatClock(target.fastSecondsPerKm)}-${formatClock(target.slowSecondsPerKm)}`;
  return `${formatClock(mid)} /km (${range} /km)`;
}

/** The cadence unit: steps per minute on foot, revolutions per minute otherwise. */
export function cadenceUnit(sport: WorkoutSport): 'spm' | 'rpm' {
  return STRIDE_SPORTS.has(sport) ? 'spm' : 'rpm';
}

/** "Zone 3 (Aerobic)"; the watch applies its own zone limits. */
export function zoneText(zone: number): string {
  const name = ZONE_NAMES[zone - 1];
  return name === undefined ? `Zone ${String(zone)}` : `Zone ${String(zone)} (${name})`;
}

/** The intensity target as the step card shows it, or `null` for No Target. */
export function targetText(target: WorkoutTarget, sport: WorkoutSport): string | null {
  switch (target.kind) {
    case 'open':
      return null;
    case 'pace':
      return paceText(target);
    case 'cadence':
      return `${String(target.low)}-${String(target.high)} ${cadenceUnit(sport)}`;
    case 'heart_rate_zone':
      return zoneText(target.zone);
    case 'heart_rate':
      return `${String(target.lowBpm)}-${String(target.highBpm)} bpm`;
  }
}

/** The step card's summary row: duration, an estimate when one can be worked out, target. */
export function stepSummary(step: WorkoutStep, sport: WorkoutSport): SummaryItem[] {
  const items = [durationSummary(step.duration)];
  const seconds = estimateSeconds(step);
  const metres = estimateMetres(step);
  if (step.duration.kind !== 'time' && seconds !== null) {
    items.push({ value: formatClock(seconds), label: 'Est Time' });
  }
  if (step.duration.kind !== 'distance' && metres !== null) {
    items.push({ value: distanceText(metres), label: 'Est Distance' });
  }
  const target = targetText(step.target, sport);
  if (target !== null) items.push({ value: target, label: 'Intensity Target' });
  return items;
}

export interface OverviewBar {
  stepType: WorkoutStepType;
  /** Relative width: estimated seconds, or `UNKNOWN_STEP_SECONDS`. */
  weight: number;
  height: BarHeight;
  colour: StepColour;
  /** Accessible text, e.g. "Run, 1.00 km". */
  label: string;
}

function bar(step: WorkoutStep, sport: WorkoutSport): OverviewBar {
  return {
    stepType: step.stepType,
    weight: estimateSeconds(step) ?? UNKNOWN_STEP_SECONDS,
    height: BAR_HEIGHTS[step.stepType],
    colour: STEP_COLOURS[step.stepType],
    label: `${stepTypeLabel(step.stepType, sport)}, ${durationSummary(step.duration).value}`,
  };
}

/** One bar per step as the watch runs it: repeats are expanded `repeatCount` times. */
export function overviewBars(blocks: WorkoutBlock[], sport: WorkoutSport): OverviewBar[] {
  const bars: OverviewBar[] = [];
  for (const block of blocks) {
    if (block.kind === 'step') {
      bars.push(bar(block, sport));
      continue;
    }
    for (let round = 0; round < block.repeatCount; round += 1) {
      for (const step of block.steps) bars.push(bar(step, sport));
    }
  }
  return bars;
}

// Editor choices: the Duration and Intensity Target "Type" selects and their starting values.

/** The Duration "Type" choices; both heart-rate kinds are one choice with Above or Below. */
export const DURATION_CHOICES = [
  { value: 'time', label: 'Time' },
  { value: 'distance', label: 'Distance' },
  { value: 'open', label: 'Lap Button Press' },
  { value: 'calories', label: 'Calories' },
  { value: 'heart_rate', label: 'Heart Rate' },
] as const;

type DurationChoice = (typeof DURATION_CHOICES)[number]['value'];

export function durationChoice(duration: WorkoutDuration): DurationChoice {
  return duration.kind === 'heart_rate_above' || duration.kind === 'heart_rate_below'
    ? 'heart_rate'
    : duration.kind;
}

/** A valid starting value for a newly picked duration type. */
export function durationForChoice(choice: DurationChoice): WorkoutDuration {
  switch (choice) {
    case 'time':
      return { kind: 'time', seconds: 300 };
    case 'distance':
      return { kind: 'distance', metres: 1000 };
    case 'open':
      return { kind: 'open' };
    case 'calories':
      return { kind: 'calories', kcal: 100 };
    case 'heart_rate':
      return { kind: 'heart_rate_above', bpm: 140 };
  }
}

export const TARGET_CHOICES = [
  { value: 'open', label: 'No Target' },
  { value: 'pace', label: 'Pace' },
  { value: 'cadence', label: 'Cadence' },
  { value: 'heart_rate_zone', label: 'Heart Rate Zone' },
  { value: 'heart_rate', label: 'Custom Heart Rate' },
] as const;

/** A valid starting value for a newly picked target type. Cadence is spm on foot, else rpm. */
export function targetForChoice(kind: WorkoutTarget['kind'], sport: WorkoutSport): WorkoutTarget {
  switch (kind) {
    case 'open':
      return { kind: 'open' };
    case 'pace':
      return { kind: 'pace', fastSecondsPerKm: 330, slowSecondsPerKm: 360 };
    case 'cadence':
      return cadenceUnit(sport) === 'spm'
        ? { kind: 'cadence', low: 160, high: 180 }
        : { kind: 'cadence', low: 80, high: 90 };
    case 'heart_rate_zone':
      return { kind: 'heart_rate_zone', zone: 2 };
    case 'heart_rate':
      return { kind: 'heart_rate', lowBpm: 130, highBpm: 150 };
  }
}

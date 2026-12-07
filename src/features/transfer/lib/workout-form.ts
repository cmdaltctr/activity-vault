// Pure state conversions for course export and structured workout builder forms.
import type { Series } from '../../../ipc/bindings/Series';
import { sportName } from '../../../shared/lib/sports';
import type { CoursePointInput } from './course';
import { MAX_WATCH_NAME_CHARS } from './name';
import type { WorkoutBlock, WorkoutDuration, WorkoutInput, WorkoutTarget } from './workout';

export type WorkoutSport = WorkoutInput['sport'];

export const WORKOUT_SPORT_OPTIONS: Array<{ value: WorkoutSport; label: string }> = [
  { value: 'running', label: 'Running' },
  { value: 'cycling', label: 'Cycling' },
  { value: 'walking', label: 'Walking' },
  { value: 'hiking', label: 'Hiking' },
  { value: 'swimming', label: 'Swimming' },
  { value: 'generic', label: 'Other sport' },
];

export type DurationMode = 'time' | 'distance';
export type TargetMode = 'open' | 'heart_rate' | 'pace';

export interface DurationDraft {
  mode: DurationMode;
  minutes: number;
  metres: number;
}

export interface RepeatDraft {
  id: number;
  repeats: number;
  workDuration: DurationDraft;
  restDuration: DurationDraft;
  targetMode: TargetMode;
  hrLow: number;
  hrHigh: number;
  paceFastSecPerKm: number;
  paceSlowSecPerKm: number;
}

export interface WorkoutFormDraft {
  name: string;
  sport: WorkoutSport;
  hasWarmup: boolean;
  warmup: DurationDraft;
  repeats: RepeatDraft[];
  hasCooldown: boolean;
  cooldown: DurationDraft;
}

export function createDefaultRepeat(id: number): RepeatDraft {
  return {
    id,
    repeats: 4,
    workDuration: { mode: 'distance', minutes: 3, metres: 400 },
    restDuration: { mode: 'time', minutes: 2, metres: 200 },
    targetMode: 'open',
    hrLow: 145,
    hrHigh: 165,
    paceFastSecPerKm: 255,
    paceSlowSecPerKm: 280,
  };
}

export const INITIAL_WORKOUT_DRAFT: WorkoutFormDraft = {
  name: '4x400',
  sport: 'running',
  hasWarmup: true,
  warmup: { mode: 'time', minutes: 10, metres: 1500 },
  repeats: [createDefaultRepeat(1)],
  hasCooldown: true,
  cooldown: { mode: 'time', minutes: 5, metres: 800 },
};

function toDuration(draft: DurationDraft): WorkoutDuration {
  return draft.mode === 'distance'
    ? { kind: 'distance', metres: draft.metres }
    : { kind: 'time', seconds: Math.round(draft.minutes * 60) };
}

function toTarget(repeat: RepeatDraft): WorkoutTarget {
  if (repeat.targetMode === 'heart_rate') {
    const low = Math.min(repeat.hrLow, repeat.hrHigh);
    const high = Math.max(repeat.hrLow, repeat.hrHigh);
    return { kind: 'heart_rate', lowBpm: low, highBpm: high };
  }
  if (repeat.targetMode === 'pace') {
    const fast = Math.min(repeat.paceFastSecPerKm, repeat.paceSlowSecPerKm);
    const slow = Math.max(repeat.paceFastSecPerKm, repeat.paceSlowSecPerKm);
    return { kind: 'pace', fastSecondsPerKm: fast, slowSecondsPerKm: slow };
  }
  return { kind: 'open' };
}

/** Converts the editable workout form into typed FIT encoder blocks. */
export function buildWorkoutBlocks(draft: WorkoutFormDraft): WorkoutBlock[] {
  const blocks: WorkoutBlock[] = [];
  if (draft.hasWarmup) {
    blocks.push({
      kind: 'step',
      label: 'Warm up',
      intensity: 'warmup',
      duration: toDuration(draft.warmup),
      target: { kind: 'open' },
    });
  }
  for (const repeat of draft.repeats) {
    blocks.push({
      kind: 'repeat',
      repeatCount: Math.max(1, Math.round(repeat.repeats)),
      work: {
        duration: toDuration(repeat.workDuration),
        target: toTarget(repeat),
      },
      rest: {
        duration: toDuration(repeat.restDuration),
        target: { kind: 'open' },
      },
    });
  }
  if (draft.hasCooldown) {
    blocks.push({
      kind: 'step',
      label: 'Cool down',
      intensity: 'cooldown',
      duration: toDuration(draft.cooldown),
      target: { kind: 'open' },
    });
  }
  return blocks;
}

/** Builds a default watch-safe ASCII course name from an activity sport name. */
export function initialCourseName(sportKey: string): string {
  const clean = sportName(sportKey)
    .replace(/[^A-Za-z0-9 _-]+/g, '')
    .trim();
  const base = clean.length > 0 ? `${clean} route` : 'Course';
  return base.slice(0, MAX_WATCH_NAME_CHARS).trim();
}

/** Extracts GPS points from an activity `Series`, preserving timestamps and distance. */
export function extractCoursePoints(series: Series): CoursePointInput[] {
  const points: CoursePointInput[] = [];
  const count = series.lat?.length ?? 0;
  for (let i = 0; i < count; i += 1) {
    const lat = series.lat?.[i] ?? null;
    const lon = series.lon?.[i] ?? null;
    if (lat === null || lon === null) continue;
    points.push({
      timeS: series.time[i] ?? 0,
      distanceM: series.distance[i] ?? null,
      lat,
      lon,
      altitudeM: series.altitude[i] ?? null,
    });
  }
  return points;
}

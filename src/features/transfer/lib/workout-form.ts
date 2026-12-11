// Workout editor state (design D4) and course export helpers. Every function is pure: the
// editor hook keeps a `WorkoutEditor` in React state and replaces it with what these return.
// A refused change (past 20 FIT steps, unknown id, past the end of a list) returns the same
// object, so callers can tell nothing happened.
import type { Series } from '../../../ipc/bindings/Series';
import { sportName } from '../../../shared/lib/sports';
import type { CoursePointInput } from './course';
import { MAX_WATCH_NAME_CHARS } from './name';
import {
  countWorkoutSteps,
  MAX_REPEAT_COUNT,
  MAX_STEP_NOTES_CHARS,
  MAX_WORKOUT_NOTES_CHARS,
  MAX_WORKOUT_STEPS,
  stepTypeLabel,
  type WorkoutBlock,
  type WorkoutDuration,
  type WorkoutInput,
  type WorkoutSport,
  type WorkoutStep,
  type WorkoutStepType,
} from './workout';

export const WORKOUT_SPORT_OPTIONS: Array<{ value: WorkoutSport; label: string }> = [
  { value: 'running', label: 'Running' },
  { value: 'cycling', label: 'Cycling' },
  { value: 'walking', label: 'Walking' },
  { value: 'hiking', label: 'Hiking' },
  { value: 'swimming', label: 'Swimming' },
  { value: 'generic', label: 'Other sport' },
];

export const STEP_LIMIT_MESSAGE = `A workout has at most ${String(MAX_WORKOUT_STEPS)} steps.`;

/** A step with its React key. */
export interface EditorStep extends WorkoutStep {
  id: number;
}

/** A repeat with its React key; its steps have their own keys. */
export interface EditorRepeat {
  kind: 'repeat';
  id: number;
  repeatCount: number;
  steps: EditorStep[];
}

export type EditorItem = ({ kind: 'step' } & EditorStep) | EditorRepeat;

export interface WorkoutEditor {
  name: string;
  sport: WorkoutSport;
  notes: string;
  items: EditorItem[];
  /** The next free id for a step or repeat. */
  nextId: number;
  /** The step open in the "Editing Step" panel, if any. */
  editingId: number | null;
}

const LAP: WorkoutDuration = { kind: 'open' };

const DISTANCE_SPORTS = new Set<WorkoutSport>(['running', 'walking', 'hiking', 'cycling']);

function newStep(stepType: WorkoutStepType, duration: WorkoutDuration): WorkoutStep {
  return { stepType, notes: '', duration, target: { kind: 'open' } };
}

/** An active step: `metres` long in a distance sport, else `seconds` long. */
function activeStep(sport: WorkoutSport, metres: number, seconds: number): WorkoutStep {
  return newStep(
    'active',
    DISTANCE_SPORTS.has(sport) ? { kind: 'distance', metres } : { kind: 'time', seconds },
  );
}

function stripStep(step: EditorStep): WorkoutStep {
  return {
    stepType: step.stepType,
    notes: step.notes,
    duration: step.duration,
    target: step.target,
  };
}

/** Converts the editor into the encoder's blocks (ids and editing state dropped). */
export function toBlocks(editor: WorkoutEditor): WorkoutBlock[] {
  return editor.items.map((item) =>
    item.kind === 'repeat'
      ? { kind: 'repeat', repeatCount: item.repeatCount, steps: item.steps.map(stripStep) }
      : { kind: 'step', ...stripStep(item) },
  );
}

/** Loads a saved or imported workout into the editor, giving every step and repeat an id. */
export function fromInput(input: WorkoutInput): WorkoutEditor {
  let nextId = 1;
  const items = input.blocks.map((block): EditorItem => {
    if (block.kind === 'step') return { ...block, id: nextId++ };
    const id = nextId++;
    const steps = block.steps.map((step) => ({ ...step, id: nextId++ }));
    return { kind: 'repeat', id, repeatCount: block.repeatCount, steps };
  });
  return {
    name: input.name,
    sport: input.sport,
    notes: input.notes,
    items,
    nextId,
    editingId: null,
  };
}

/** A new workout as Garmin Connect starts one: warm-up, one active step, cool-down. */
export function newWorkoutEditor(sport: WorkoutSport = 'running'): WorkoutEditor {
  return fromInput({
    name: `${stepTypeLabel('active', sport)} Workout`,
    sport,
    notes: '',
    blocks: [newStep('warmup', LAP), activeStep(sport, 1000, 600), newStep('cooldown', LAP)].map(
      (step) => ({
        kind: 'step',
        ...step,
      }),
    ),
  });
}

/** FIT `workout_step` messages the editor would write (a repeat is its steps plus 1). */
export function editorStepCount(editor: WorkoutEditor): number {
  return countWorkoutSteps(toBlocks(editor));
}

function fits(editor: WorkoutEditor, extra: number): boolean {
  return editorStepCount(editor) + extra <= MAX_WORKOUT_STEPS;
}

/** Appends the sport's active step and opens it for editing. */
export function addStep(editor: WorkoutEditor): WorkoutEditor {
  if (!fits(editor, 1)) return editor;
  const id = editor.nextId;
  const item: EditorItem = { kind: 'step', ...activeStep(editor.sport, 1000, 600), id };
  return { ...editor, items: [...editor.items, item], nextId: id + 1, editingId: id };
}

/** Appends 2 x (active 400 m or 2 min, Recover 2 min). */
export function addRepeat(editor: WorkoutEditor): WorkoutEditor {
  const steps = [
    activeStep(editor.sport, 400, 120),
    newStep('recovery', { kind: 'time', seconds: 120 }),
  ];
  if (!fits(editor, steps.length + 1)) return editor;
  const id = editor.nextId;
  const repeat: EditorRepeat = {
    kind: 'repeat',
    id,
    repeatCount: 2,
    steps: steps.map((step, index) => ({ ...step, id: id + 1 + index })),
  };
  return { ...editor, items: [...editor.items, repeat], nextId: id + 1 + steps.length };
}

/** Appends the sport's active step to a repeat and opens it for editing. */
export function addStepToRepeat(editor: WorkoutEditor, repeatId: number): WorkoutEditor {
  const target = editor.items.find((item) => item.id === repeatId);
  if (target?.kind !== 'repeat' || !fits(editor, 1)) return editor;
  const id = editor.nextId;
  const items = editor.items.map((item) =>
    item === target
      ? { ...target, steps: [...target.steps, { ...activeStep(editor.sport, 1000, 600), id }] }
      : item,
  );
  return { ...editor, items, nextId: id + 1, editingId: id };
}

/** Replaces the values of the step with `id`, wherever it is. */
export function updateStep(editor: WorkoutEditor, id: number, step: WorkoutStep): WorkoutEditor {
  const items = editor.items.map((item): EditorItem => {
    if (item.kind === 'step') return item.id === id ? { kind: 'step', ...step, id } : item;
    return {
      ...item,
      steps: item.steps.map((child) => (child.id === id ? { ...step, id } : child)),
    };
  });
  return { ...editor, items };
}

export function setRepeatCount(
  editor: WorkoutEditor,
  id: number,
  repeatCount: number,
): WorkoutEditor {
  const items = editor.items.map((item) =>
    item.kind === 'repeat' && item.id === id ? { ...item, repeatCount } : item,
  );
  return { ...editor, items };
}

export function setEditing(editor: WorkoutEditor, id: number | null): WorkoutEditor {
  return { ...editor, editingId: id };
}

/** Changes one list (top level, or one repeat's steps) at the index of `id`; `null` refuses. */
type ListEdit = <T extends { id: number }>(list: readonly T[], index: number) => T[] | null;

function editList(editor: WorkoutEditor, id: number, edit: ListEdit): WorkoutEditor {
  const top = editor.items.findIndex((item) => item.id === id);
  if (top >= 0) {
    const items = edit(editor.items, top);
    return items === null ? editor : { ...editor, items };
  }
  for (const repeat of editor.items) {
    if (repeat.kind !== 'repeat') continue;
    const index = repeat.steps.findIndex((step) => step.id === id);
    if (index < 0) continue;
    const steps = edit(repeat.steps, index);
    if (steps === null) return editor;
    return {
      ...editor,
      items: editor.items.map((item) => (item === repeat ? { ...repeat, steps } : item)),
    };
  }
  return editor;
}

function findItem(editor: WorkoutEditor, id: number): EditorItem | EditorStep | undefined {
  for (const item of editor.items) {
    if (item.id === id) return item;
    if (item.kind === 'repeat') {
      const step = item.steps.find((child) => child.id === id);
      if (step !== undefined) return step;
    }
  }
  return undefined;
}

function isRepeat(item: { id: number }): item is EditorRepeat {
  return 'kind' in item && item.kind === 'repeat';
}

/** Copies a step or repeat right after itself, with new ids. */
export function duplicateItem(editor: WorkoutEditor, id: number): WorkoutEditor {
  const original = findItem(editor, id);
  if (original === undefined) return editor;
  if (!fits(editor, isRepeat(original) ? original.steps.length + 1 : 1)) return editor;
  let nextId = editor.nextId;
  const next = editList(editor, id, (list, index) => {
    const copy = { ...list[index], id: nextId++ } as (typeof list)[number];
    if (isRepeat(copy)) copy.steps = copy.steps.map((step) => ({ ...step, id: nextId++ }));
    return [...list.slice(0, index + 1), copy, ...list.slice(index + 1)];
  });
  return { ...next, nextId };
}

/** Moves a step or repeat one place up (-1) or down (1) within its own list. */
export function moveItem(editor: WorkoutEditor, id: number, delta: -1 | 1): WorkoutEditor {
  return editList(editor, id, (list, index) => {
    const to = index + delta;
    const moved = list[index];
    const other = list[to];
    if (moved === undefined || other === undefined) return null;
    const next = [...list];
    next[to] = moved;
    next[index] = other;
    return next;
  });
}

/** Deletes a step or repeat. Deleting the last step of a repeat deletes the repeat. */
export function deleteItem(editor: WorkoutEditor, id: number): WorkoutEditor {
  const onlyChildOf = editor.items.find(
    (item) => item.kind === 'repeat' && item.steps.length === 1 && item.steps[0]?.id === id,
  );
  if (onlyChildOf !== undefined) return deleteItem(editor, onlyChildOf.id);
  const next = editList(editor, id, (list, index) => list.filter((_, i) => i !== index));
  if (next === editor) return editor;
  const isOpen = next.editingId !== null && findItem(next, next.editingId) !== undefined;
  return isOpen ? next : { ...next, editingId: null };
}

/**
 * Reads a clock as typed: `m:ss` or `h:mm:ss`, seconds (and minutes after hours) below 60.
 * Returns whole seconds, or `null` for anything else.
 */
export function parseClock(text: string): number | null {
  const match = /^(?:(\d+):([0-5]\d):|(\d+):)([0-5]\d)$/.exec(text.trim());
  if (match === null) return null;
  const [, hours, minutesAfterHours, minutesOnly, secs] = match;
  const minutes = Number(minutesAfterHours ?? minutesOnly);
  return Number(hours ?? 0) * 3600 + minutes * 60 + Number(secs);
}

function within(value: number, low: number, high: number): boolean {
  return Number.isInteger(value) && value >= low && value <= high;
}

/** `message` when `value` is not a whole number from `low` to `high`, else `null`. */
function check(value: number, low: number, high: number, message: string): string | null {
  return within(value, low, high) ? null : message;
}

/** `message` unless `low..=high` is a whole-number range inside `min..=max`. */
function checkRange(
  [low, high]: [number, number],
  [min, max]: [number, number],
  message: string,
): string | null {
  return within(low, min, max) && within(high, min, max) && low <= high ? null : message;
}

function durationProblem(duration: WorkoutStep['duration']): string | null {
  switch (duration.kind) {
    case 'time':
      return check(duration.seconds, 1, 86_400, 'Enter a time from 0:01 to 24:00:00.');
    case 'distance':
      return check(duration.metres, 1, 1_000_000, 'Enter a distance from 1 m to 1,000 km.');
    case 'open':
      return null;
    case 'calories':
      return check(duration.kcal, 1, 9999, 'Enter calories from 1 to 9,999 kcal.');
    case 'heart_rate_above':
    case 'heart_rate_below':
      return check(
        duration.bpm,
        40,
        240,
        `${String(duration.bpm)} is not within permissible limits (40 to 240 bpm).`,
      );
  }
}

function targetProblem(target: WorkoutStep['target']): string | null {
  switch (target.kind) {
    case 'open':
      return null;
    case 'pace':
      return checkRange(
        [target.fastSecondsPerKm, target.slowSecondsPerKm],
        [60, 3600],
        'Enter paces from 1:00 to 60:00 /km, the faster one first.',
      );
    case 'cadence':
      return checkRange(
        [target.low, target.high],
        [1, 300],
        'Enter a cadence from 1 to 300, low to high.',
      );
    case 'heart_rate_zone':
      return check(target.zone, 1, 5, 'Pick a heart rate zone from 1 to 5.');
    case 'heart_rate':
      return checkRange(
        [target.lowBpm, target.highBpm],
        [40, 240],
        'Enter a heart rate from 40 to 240 bpm, low to high.',
      );
  }
}

/** Characters as Rust `chars().count()` counts them (Unicode code points). */
export function charCount(text: string): number {
  return Array.from(text).length;
}

/** The message for a repeat count outside 1 to 99, or `null`. */
export function repeatCountProblem(count: number): string | null {
  return check(count, 1, MAX_REPEAT_COUNT, `A repeat runs 1 to ${String(MAX_REPEAT_COUNT)} times.`);
}

interface StepProblems {
  duration: string | null;
  target: string | null;
  notes: string | null;
}

/** The message for each out-of-range part of a step (design D1 bounds), shown by the field. */
export function stepProblems(step: WorkoutStep): StepProblems {
  return {
    duration: durationProblem(step.duration),
    target: targetProblem(step.target),
    notes:
      charCount(step.notes) > MAX_STEP_NOTES_CHARS
        ? `Notes can be at most ${String(MAX_STEP_NOTES_CHARS)} characters.`
        : null,
  };
}

/** Whether any part of the step is out of range. */
export function hasStepProblem(step: WorkoutStep): boolean {
  const problems = stepProblems(step);
  return problems.duration !== null || problems.target !== null || problems.notes !== null;
}

/** Why the workout cannot be saved or sent yet (the name is checked separately), or `null`. */
export function editorProblem(editor: WorkoutEditor): string | null {
  if (editor.items.length === 0) return 'Add at least one step.';
  if (editorStepCount(editor) > MAX_WORKOUT_STEPS) return STEP_LIMIT_MESSAGE;
  const repeats = editor.items.filter((item) => item.kind === 'repeat');
  const repeatProblem = repeats.map((repeat) => repeatCountProblem(repeat.repeatCount));
  const firstRepeatProblem = repeatProblem.find((problem) => problem !== null);
  if (firstRepeatProblem !== undefined) return firstRepeatProblem;
  const steps = editor.items.flatMap((item) => (item.kind === 'repeat' ? item.steps : [item]));
  if (steps.some(hasStepProblem)) return 'Fix the highlighted step values.';
  if (charCount(editor.notes) > MAX_WORKOUT_NOTES_CHARS) {
    return `Workout notes can be at most ${String(MAX_WORKOUT_NOTES_CHARS)} characters.`;
  }
  return null;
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

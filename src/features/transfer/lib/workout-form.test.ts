import { describe, expect, test } from 'vitest';

import type { Series } from '../../../ipc/bindings/Series';
import type { WorkoutBlock, WorkoutInput, WorkoutStep } from './workout';
import {
  addRepeat,
  addStep,
  addStepToRepeat,
  charCount,
  deleteItem,
  duplicateItem,
  editorProblem,
  editorStepCount,
  extractCoursePoints,
  type EditorItem,
  type EditorRepeat,
  fromInput,
  initialCourseName,
  moveItem,
  newWorkoutEditor,
  parseClock,
  repeatCountProblem,
  setEditing,
  setRepeatCount,
  STEP_LIMIT_MESSAGE,
  stepProblems,
  toBlocks,
  updateStep,
  WORKOUT_SPORT_OPTIONS,
  type WorkoutEditor,
} from './workout-form';

function step(overrides: Partial<WorkoutStep> = {}): WorkoutStep {
  return {
    stepType: 'active',
    notes: '',
    duration: { kind: 'time', seconds: 60 },
    target: { kind: 'open' },
    ...overrides,
  };
}

function input(blocks: WorkoutBlock[], overrides: Partial<WorkoutInput> = {}): WorkoutInput {
  return { name: 'Test', sport: 'running', notes: '', blocks, ...overrides };
}

/** A workout of `count` single steps. */
function editorWithSteps(count: number): WorkoutEditor {
  const blocks: WorkoutBlock[] = Array.from({ length: count }, (_, i) => ({
    kind: 'step',
    ...step({ duration: { kind: 'time', seconds: i + 1 } }),
  }));
  return fromInput(input(blocks));
}

/** The repeat at `index` in the editor; fails the test if it is not one. */
function repeatAt(editor: WorkoutEditor, index: number): EditorRepeat {
  const item = editor.items[index];
  if (item?.kind !== 'repeat') throw new Error(`item ${String(index)} is not a repeat`);
  return item;
}

/** The steps of the repeat block at `index` once converted. */
function repeatSteps(editor: WorkoutEditor, index: number): WorkoutStep[] {
  const block = toBlocks(editor)[index];
  if (block?.kind !== 'repeat') throw new Error(`block ${String(index)} is not a repeat`);
  return block.steps;
}

function ids(items: EditorItem[]): number[] {
  return items.map((item) => item.id);
}

function seconds(editor: WorkoutEditor): number[] {
  return toBlocks(editor).map((block) =>
    block.kind === 'step' && block.duration.kind === 'time' ? block.duration.seconds : -1,
  );
}

describe('newWorkoutEditor', () => {
  test('starts like Garmin Connect: warm-up lap, 1 km active step, cool-down lap', () => {
    const editor = newWorkoutEditor('running');
    expect(editor.name).toBe('Run Workout');
    expect(editor.sport).toBe('running');
    expect(editor.notes).toBe('');
    expect(editor.editingId).toBeNull();
    expect(toBlocks(editor)).toEqual([
      {
        kind: 'step',
        stepType: 'warmup',
        notes: '',
        duration: { kind: 'open' },
        target: { kind: 'open' },
      },
      {
        kind: 'step',
        stepType: 'active',
        notes: '',
        duration: { kind: 'distance', metres: 1000 },
        target: { kind: 'open' },
      },
      {
        kind: 'step',
        stepType: 'cooldown',
        notes: '',
        duration: { kind: 'open' },
        target: { kind: 'open' },
      },
    ]);
    expect(new Set(ids(editor.items)).size).toBe(3);
  });

  test('offers the six watch sports', () => {
    expect(WORKOUT_SPORT_OPTIONS).toEqual([
      { value: 'running', label: 'Running' },
      { value: 'cycling', label: 'Cycling' },
      { value: 'walking', label: 'Walking' },
      { value: 'hiking', label: 'Hiking' },
      { value: 'swimming', label: 'Swimming' },
      { value: 'generic', label: 'Other sport' },
    ]);
  });

  test('uses distance for every distance sport and 10 minutes otherwise', () => {
    for (const sport of ['running', 'walking', 'hiking', 'cycling'] as const) {
      expect(toBlocks(newWorkoutEditor(sport))[1]).toMatchObject({
        duration: { kind: 'distance', metres: 1000 },
      });
    }
    for (const sport of ['swimming', 'generic'] as const) {
      expect(toBlocks(newWorkoutEditor(sport))[1]).toMatchObject({
        duration: { kind: 'time', seconds: 600 },
      });
    }
    expect(newWorkoutEditor('generic').name).toBe('Active Workout');
    expect(newWorkoutEditor().sport).toBe('running');
  });
});

describe('add', () => {
  test('Add Step appends an active step and opens it for editing', () => {
    const before = newWorkoutEditor('swimming');
    const after = addStep(before);
    expect(after.items).toHaveLength(4);
    const added = after.items[3];
    expect(added).toMatchObject({
      kind: 'step',
      stepType: 'active',
      duration: { kind: 'time', seconds: 600 },
    });
    expect(after.editingId).toBe(added?.id);
    expect(before.items).toHaveLength(3);
  });

  test('Add Repeat appends 2 x (active 400 m, Recover 2 min) for a distance sport', () => {
    const after = addRepeat(newWorkoutEditor('running'));
    expect(toBlocks(after)[3]).toEqual({
      kind: 'repeat',
      repeatCount: 2,
      steps: [
        {
          stepType: 'active',
          notes: '',
          duration: { kind: 'distance', metres: 400 },
          target: { kind: 'open' },
        },
        {
          stepType: 'recovery',
          notes: '',
          duration: { kind: 'time', seconds: 120 },
          target: { kind: 'open' },
        },
      ],
    });
    expect(editorStepCount(after)).toBe(6);
  });

  test('Add Repeat uses 2 minutes of work for a time sport', () => {
    const after = addRepeat(newWorkoutEditor('generic'));
    expect(repeatSteps(after, 3)[0]?.duration).toEqual({
      kind: 'time',
      seconds: 120,
    });
  });

  test('gives every new step and repeat a fresh id', () => {
    let editor = newWorkoutEditor();
    editor = addRepeat(addStep(addRepeat(editor)));
    const all: number[] = [];
    for (const item of editor.items) {
      all.push(item.id);
      if (item.kind === 'repeat') all.push(...item.steps.map((s) => s.id));
    }
    expect(new Set(all).size).toBe(all.length);
  });

  test('adds a step inside a repeat', () => {
    const editor = addRepeat(newWorkoutEditor());
    const repeatId = editor.items[3]?.id ?? -1;
    const after = addStepToRepeat(editor, repeatId);
    const repeat = repeatAt(after, 3);
    expect(repeat.steps).toHaveLength(3);
    expect(repeat.steps[2]?.stepType).toBe('active');
    expect(after.editingId).toBe(repeat.steps[2]?.id);
    expect(addStepToRepeat(editor, 9999)).toBe(editor);
    expect(after.nextId).toBe(editor.nextId + 1);
  });

  test('refuses past 20 FIT steps and allows exactly 20', () => {
    const nineteen = editorWithSteps(19);
    expect(editorStepCount(addStep(nineteen))).toBe(20);
    const twenty = editorWithSteps(20);
    expect(addStep(twenty)).toBe(twenty);
    const eighteen = editorWithSteps(18);
    expect(addRepeat(eighteen)).toBe(eighteen);
    const seventeen = editorWithSteps(17);
    expect(editorStepCount(addRepeat(seventeen))).toBe(20);
    const withRepeat = addRepeat(editorWithSteps(17));
    expect(addStepToRepeat(withRepeat, withRepeat.items[17]?.id ?? -1)).toBe(withRepeat);
    expect(STEP_LIMIT_MESSAGE).toBe('A workout has at most 20 steps.');
  });
});

describe('update and repeat count', () => {
  test('updates a top-level step and a step inside a repeat by id', () => {
    const editor = addRepeat(newWorkoutEditor());
    const topId = editor.items[0]?.id ?? -1;
    const changed = updateStep(editor, topId, step({ stepType: 'rest', notes: 'Easy' }));
    expect(toBlocks(changed)[0]).toEqual({
      kind: 'step',
      ...step({ stepType: 'rest', notes: 'Easy' }),
    });
    expect(changed.items[0]).toEqual({
      kind: 'step',
      ...step({ stepType: 'rest', notes: 'Easy' }),
      id: topId,
    });

    const childId = repeatAt(editor, 3).steps[1]?.id ?? -1;
    const inner = updateStep(editor, childId, step({ stepType: 'other' }));
    expect(repeatSteps(inner, 3)[1]).toEqual(step({ stepType: 'other' }));
    expect(toBlocks(inner).slice(0, 3)).toEqual(toBlocks(editor).slice(0, 3));
  });

  test('sets the repeat count and ignores ids that are not repeats', () => {
    const editor = addRepeat(newWorkoutEditor());
    const repeatId = editor.items[3]?.id ?? -1;
    const after = setRepeatCount(editor, repeatId, 7);
    expect(toBlocks(after)[3]).toMatchObject({ kind: 'repeat', repeatCount: 7 });
    const stepId = editor.items[0]?.id ?? -1;
    expect(setRepeatCount(editor, stepId, 7).items).toEqual(editor.items);
  });

  test('setEditing opens and closes one item', () => {
    const editor = newWorkoutEditor();
    const id = editor.items[1]?.id ?? -1;
    expect(setEditing(editor, id).editingId).toBe(id);
    expect(setEditing(setEditing(editor, id), null).editingId).toBeNull();
  });
});

describe('duplicate', () => {
  test('duplicates a step right after itself with a new id', () => {
    const editor = editorWithSteps(3);
    const after = duplicateItem(editor, editor.items[1]?.id ?? -1);
    expect(seconds(after)).toEqual([1, 2, 2, 3]);
    expect(new Set(ids(after.items)).size).toBe(4);
  });

  test('duplicates a repeat with new ids for it and its steps', () => {
    const editor = addRepeat(newWorkoutEditor());
    const repeatId = editor.items[3]?.id ?? -1;
    const after = duplicateItem(editor, repeatId);
    expect(toBlocks(after)[4]).toEqual(toBlocks(editor)[3]);
    const first = repeatAt(after, 3);
    const second = repeatAt(after, 4);
    expect(second.id).not.toBe(first.id);
    const firstIds = first.steps.map((s) => s.id);
    const secondIds = second.steps.map((s) => s.id);
    expect(secondIds.some((id) => firstIds.includes(id))).toBe(false);
    expect(editorStepCount(after)).toBe(9);
  });

  test('duplicates a step inside its repeat', () => {
    const editor = addRepeat(newWorkoutEditor());
    const childId = repeatAt(editor, 3).steps[0]?.id ?? -1;
    const after = duplicateItem(editor, childId);
    expect(repeatSteps(after, 3).map((s) => s.stepType)).toEqual(['active', 'active', 'recovery']);
  });

  test('finds steps in a later repeat', () => {
    const editor = addRepeat(addRepeat(newWorkoutEditor()));
    const childId = repeatAt(editor, 4).steps[1]?.id ?? -1;
    expect(repeatSteps(duplicateItem(editor, childId), 4)).toHaveLength(3);
    const editing = setEditing(editor, childId);
    expect(deleteItem(editing, editor.items[0]?.id ?? -1).editingId).toBe(childId);
  });

  test('refuses a duplicate past 20 FIT steps', () => {
    const twenty = editorWithSteps(20);
    expect(duplicateItem(twenty, twenty.items[0]?.id ?? -1)).toBe(twenty);
    const withRepeat = addRepeat(editorWithSteps(15));
    expect(editorStepCount(withRepeat)).toBe(18);
    expect(duplicateItem(withRepeat, withRepeat.items[15]?.id ?? -1)).toBe(withRepeat);
    expect(duplicateItem(withRepeat, 9999)).toBe(withRepeat);
  });
});

describe('move', () => {
  test('moves a top-level item up and down within the list', () => {
    const editor = editorWithSteps(3);
    const lastId = editor.items[2]?.id ?? -1;
    expect(seconds(moveItem(editor, lastId, -1))).toEqual([1, 3, 2]);
    const firstId = editor.items[0]?.id ?? -1;
    expect(seconds(moveItem(editor, firstId, 1))).toEqual([2, 1, 3]);
  });

  test('does nothing past either end', () => {
    const editor = editorWithSteps(3);
    expect(moveItem(editor, editor.items[0]?.id ?? -1, -1)).toBe(editor);
    expect(moveItem(editor, editor.items[2]?.id ?? -1, 1)).toBe(editor);
    expect(moveItem(editor, 9999, 1)).toBe(editor);
  });

  test('moves the cool-down above a repeat', () => {
    const editor = addRepeat(newWorkoutEditor());
    const coolId = editor.items[2]?.id ?? -1;
    const after = moveItem(moveItem(editor, coolId, 1), coolId, -1);
    expect(toBlocks(after).map((b) => b.kind)).toEqual(['step', 'step', 'step', 'repeat']);
    const moved = moveItem(editor, coolId, 1);
    expect(toBlocks(moved).map((b) => (b.kind === 'step' ? b.stepType : 'repeat'))).toEqual([
      'warmup',
      'active',
      'repeat',
      'cooldown',
    ]);
  });

  test('moves a step only within its repeat', () => {
    const editor = addRepeat(newWorkoutEditor());
    const recoverId = repeatAt(editor, 3).steps[1]?.id ?? -1;
    const after = moveItem(editor, recoverId, -1);
    expect(repeatSteps(after, 3).map((s) => s.stepType)).toEqual(['recovery', 'active']);
    expect(moveItem(after, recoverId, -1)).toBe(after);
    expect(toBlocks(after).slice(0, 3)).toEqual(toBlocks(editor).slice(0, 3));
  });
});

describe('delete', () => {
  test('deletes a top-level step or repeat', () => {
    const editor = addRepeat(newWorkoutEditor());
    const repeatId = editor.items[3]?.id ?? -1;
    expect(toBlocks(deleteItem(editor, repeatId))).toEqual(toBlocks(newWorkoutEditor()));
    const afterStep = deleteItem(editor, editor.items[0]?.id ?? -1);
    expect(afterStep.items).toHaveLength(3);
    expect(afterStep.items[0]?.id).toBe(editor.items[1]?.id);
  });

  test('deletes a step inside a repeat, and the repeat with its last step', () => {
    const editor = addRepeat(newWorkoutEditor());
    const [workId, recoverId] = repeatAt(editor, 3).steps.map((s) => s.id);
    const one = deleteItem(editor, workId ?? -1);
    expect(repeatSteps(one, 3).map((s) => s.stepType)).toEqual(['recovery']);
    const none = deleteItem(one, recoverId ?? -1);
    expect(none.items).toHaveLength(3);
  });

  test('closes the editor when the item being edited is deleted', () => {
    const editor = newWorkoutEditor();
    const id = editor.items[1]?.id ?? -1;
    const otherId = editor.items[0]?.id ?? -1;
    expect(deleteItem(setEditing(editor, id), id).editingId).toBeNull();
    expect(deleteItem(setEditing(editor, id), otherId).editingId).toBe(id);
    expect(deleteItem(editor, 9999)).toBe(editor);
  });

  test('closes the editor when a repeat holding the edited step is deleted', () => {
    const editor = addRepeat(newWorkoutEditor());
    const repeat = repeatAt(editor, 3);
    const childId = repeat.steps[0]?.id ?? -1;
    expect(deleteItem(setEditing(editor, childId), repeat.id).editingId).toBeNull();
  });
});

describe('fromInput and toBlocks', () => {
  test('round-trips a workout with name, sport, notes and repeats', () => {
    const original = input(
      [
        { kind: 'step', ...step({ stepType: 'warmup', notes: 'Slow' }) },
        {
          kind: 'repeat',
          repeatCount: 5,
          steps: [step(), step({ stepType: 'recovery' }), step({ stepType: 'rest' })],
        },
        { kind: 'step', ...step({ stepType: 'cooldown' }) },
      ],
      { name: 'Hill 3s', sport: 'hiking', notes: 'Hills' },
    );
    const editor = fromInput(original);
    expect(editor.name).toBe('Hill 3s');
    expect(editor.sport).toBe('hiking');
    expect(editor.notes).toBe('Hills');
    expect(editor.editingId).toBeNull();
    expect(toBlocks(editor)).toEqual(original.blocks);
    expect(editorStepCount(editor)).toBe(6);
    const next = addStep(editor);
    const all = next.items.flatMap((item) =>
      item.kind === 'repeat' ? [item.id, ...item.steps.map((s) => s.id)] : [item.id],
    );
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('parseClock', () => {
  test('reads m:ss and h:mm:ss', () => {
    expect(parseClock('5:30')).toBe(330);
    expect(parseClock(' 10:00 ')).toBe(600);
    expect(parseClock('0:05')).toBe(5);
    expect(parseClock('1:02:03')).toBe(3723);
    expect(parseClock('10:00:00')).toBe(36_000);
    expect(parseClock('90:00')).toBe(5400);
  });

  test('refuses anything else', () => {
    for (const text of [
      '',
      '5',
      '5:',
      ':30',
      '5:60',
      '5:3',
      '1:60:00',
      'a:bc',
      '1:2:3:4',
      '5:30x',
    ]) {
      expect(parseClock(text)).toBeNull();
    }
  });
});

describe('stepProblems', () => {
  test('accepts every bound', () => {
    const good: WorkoutStep[] = [
      step({ duration: { kind: 'time', seconds: 1 } }),
      step({ duration: { kind: 'time', seconds: 86_400 } }),
      step({ duration: { kind: 'distance', metres: 1 } }),
      step({ duration: { kind: 'distance', metres: 1_000_000 } }),
      step({ duration: { kind: 'open' } }),
      step({ duration: { kind: 'calories', kcal: 1 } }),
      step({ duration: { kind: 'calories', kcal: 9999 } }),
      step({ duration: { kind: 'heart_rate_above', bpm: 40 } }),
      step({ duration: { kind: 'heart_rate_below', bpm: 240 } }),
      step({ target: { kind: 'pace', fastSecondsPerKm: 60, slowSecondsPerKm: 60 } }),
      step({ target: { kind: 'pace', fastSecondsPerKm: 330, slowSecondsPerKm: 3600 } }),
      step({ target: { kind: 'cadence', low: 1, high: 300 } }),
      step({ target: { kind: 'heart_rate_zone', zone: 1 } }),
      step({ target: { kind: 'heart_rate_zone', zone: 5 } }),
      step({ target: { kind: 'heart_rate', lowBpm: 40, highBpm: 240 } }),
      step({ notes: 'x'.repeat(200) }),
    ];
    for (const item of good) {
      expect(stepProblems(item)).toEqual({ duration: null, target: null, notes: null });
    }
  });

  test('names the out-of-range duration', () => {
    expect(stepProblems(step({ duration: { kind: 'heart_rate_above', bpm: 0 } })).duration).toBe(
      '0 is not within permissible limits (40 to 240 bpm).',
    );
    const bad: WorkoutStep['duration'][] = [
      { kind: 'time', seconds: 0 },
      { kind: 'time', seconds: 86_401 },
      { kind: 'time', seconds: 1.5 },
      { kind: 'distance', metres: 0 },
      { kind: 'distance', metres: 1_000_001 },
      { kind: 'calories', kcal: 0 },
      { kind: 'calories', kcal: 10_000 },
      { kind: 'heart_rate_above', bpm: 39 },
      { kind: 'heart_rate_below', bpm: 241 },
    ];
    for (const duration of bad) {
      expect(stepProblems(step({ duration })).duration).not.toBeNull();
    }
    expect(stepProblems(step({ duration: { kind: 'time', seconds: 0 } })).duration).toBe(
      'Enter a time from 0:01 to 24:00:00.',
    );
    expect(stepProblems(step({ duration: { kind: 'distance', metres: 0 } })).duration).toBe(
      'Enter a distance from 1 m to 1,000 km.',
    );
    expect(stepProblems(step({ duration: { kind: 'calories', kcal: 0 } })).duration).toBe(
      'Enter calories from 1 to 9,999 kcal.',
    );
  });

  test('names the out-of-range target', () => {
    const bad: WorkoutStep['target'][] = [
      { kind: 'pace', fastSecondsPerKm: 59, slowSecondsPerKm: 300 },
      { kind: 'pace', fastSecondsPerKm: 400, slowSecondsPerKm: 300 },
      { kind: 'pace', fastSecondsPerKm: 300, slowSecondsPerKm: 3601 },
      { kind: 'cadence', low: 0, high: 100 },
      { kind: 'cadence', low: 200, high: 100 },
      { kind: 'cadence', low: 100, high: 301 },
      { kind: 'heart_rate_zone', zone: 0 },
      { kind: 'heart_rate_zone', zone: 6 },
      { kind: 'heart_rate', lowBpm: 39, highBpm: 150 },
      { kind: 'heart_rate', lowBpm: 160, highBpm: 150 },
      { kind: 'heart_rate', lowBpm: 140, highBpm: 241 },
    ];
    for (const target of bad) {
      expect(stepProblems(step({ target })).target).not.toBeNull();
    }
    expect(
      stepProblems(step({ target: { kind: 'pace', fastSecondsPerKm: 400, slowSecondsPerKm: 300 } }))
        .target,
    ).toBe('Enter paces from 1:00 to 60:00 /km, the faster one first.');
    expect(stepProblems(step({ target: { kind: 'cadence', low: 0, high: 1 } })).target).toBe(
      'Enter a cadence from 1 to 300, low to high.',
    );
    expect(stepProblems(step({ target: { kind: 'heart_rate_zone', zone: 0 } })).target).toBe(
      'Pick a heart rate zone from 1 to 5.',
    );
    expect(
      stepProblems(step({ target: { kind: 'heart_rate', lowBpm: 0, highBpm: 150 } })).target,
    ).toBe('Enter a heart rate from 40 to 240 bpm, low to high.');
  });

  test('refuses notes over 200 characters', () => {
    expect(stepProblems(step({ notes: 'x'.repeat(201) })).notes).toBe(
      'Notes can be at most 200 characters.',
    );
  });
});

describe('editorProblem', () => {
  test('is null for a valid workout', () => {
    expect(editorProblem(newWorkoutEditor())).toBeNull();
  });

  test('reports empty workouts, bad steps, bad repeat counts, long notes and too many steps', () => {
    expect(editorProblem(fromInput(input([])))).toBe('Add at least one step.');
    expect(
      editorProblem(
        fromInput(input([{ kind: 'step', ...step({ duration: { kind: 'time', seconds: 0 } }) }])),
      ),
    ).toBe('Fix the highlighted step values.');
    const badTarget = step({ target: { kind: 'heart_rate_zone', zone: 6 } });
    expect(editorProblem(fromInput(input([{ kind: 'step', ...badTarget }])))).toBe(
      'Fix the highlighted step values.',
    );
    expect(
      editorProblem(
        fromInput(
          input([{ kind: 'repeat', repeatCount: 2, steps: [step({ notes: 'x'.repeat(201) })] }]),
        ),
      ),
    ).toBe('Fix the highlighted step values.');
    for (const repeatCount of [0, 100, 2.5]) {
      expect(
        editorProblem(fromInput(input([{ kind: 'repeat', repeatCount, steps: [step()] }]))),
      ).toBe('A repeat runs 1 to 99 times.');
    }
    for (const repeatCount of [1, 99]) {
      expect(
        editorProblem(fromInput(input([{ kind: 'repeat', repeatCount, steps: [step()] }]))),
      ).toBeNull();
    }
    expect(
      editorProblem(fromInput(input([{ kind: 'step', ...step() }], { notes: 'x'.repeat(513) }))),
    ).toBe('Workout notes can be at most 512 characters.');
    expect(
      editorProblem(fromInput(input([{ kind: 'step', ...step() }], { notes: 'x'.repeat(512) }))),
    ).toBeNull();
    const over = fromInput(
      input(Array.from({ length: 21 }, () => ({ kind: 'step' as const, ...step() }))),
    );
    expect(editorProblem(over)).toBe(STEP_LIMIT_MESSAGE);
  });
});

describe('counts', () => {
  test('repeat count runs 1 to 99', () => {
    expect(repeatCountProblem(1)).toBeNull();
    expect(repeatCountProblem(99)).toBeNull();
    expect(repeatCountProblem(0)).toBe('A repeat runs 1 to 99 times.');
    expect(repeatCountProblem(100)).not.toBeNull();
  });

  test('counts characters as Unicode code points, like Rust', () => {
    expect(charCount('abc')).toBe(3);
    expect(charCount('\u{1F3C3}')).toBe(1);
    expect(stepProblems(step({ notes: '\u{1F3C3}'.repeat(200) })).notes).toBeNull();
  });
});

describe('course helpers', () => {
  test('names a course after the sport, watch-safe and at most 15 characters', () => {
    expect(initialCourseName('running')).toBe('Running route');
    expect(initialCourseName('indoor_cycling')).toBe('Indoor cycling');
    expect(initialCourseName('\u00e9_run')).toBe('run route');
    expect(initialCourseName('\u00fc')).toBe('Course');
    expect(initialCourseName('\u00e9_mountain_bike')).toBe('mountain bike r');
  });

  test('keeps only samples with a position, with time, distance and altitude', () => {
    const series: Series = {
      sampleCount: 4,
      time: [0, 1, 2, 3],
      distance: [0, null, 20, 30],
      altitude: [5, 6, null, 8],
      heartRate: [],
      speed: [],
      cadence: [],
      temperature: [],
      lat: [1, null, 3, 4],
      lon: [10, 20, 30, null],
    };
    expect(extractCoursePoints(series)).toEqual([
      { timeS: 0, distanceM: 0, lat: 1, lon: 10, altitudeM: 5 },
      { timeS: 2, distanceM: 20, lat: 3, lon: 30, altitudeM: null },
    ]);
    expect(extractCoursePoints({ ...series, lat: null, lon: null })).toEqual([]);
    expect(extractCoursePoints({ ...series, lon: null })).toEqual([]);
  });
});

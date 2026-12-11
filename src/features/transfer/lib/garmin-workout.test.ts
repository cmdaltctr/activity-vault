import { describe, expect, it } from 'vitest';

import type { GarminWorkoutStep } from '../../../ipc/bindings/GarminWorkoutStep';
import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { convertGarminWorkout } from './garmin-workout';
import { encodeWorkout, type WorkoutStep } from './workout';

function step(overrides: Partial<GarminWorkoutStep> = {}): GarminWorkoutStep {
  return {
    kind: 'step',
    stepType: 'interval',
    endCondition: 'time',
    endValue: 300,
    targetType: 'no.target',
    targetLow: null,
    targetHigh: null,
    iterations: null,
    steps: [],
    ...overrides,
  };
}

function repeat(iterations: number | null, steps: GarminWorkoutStep[]): GarminWorkoutStep {
  return step({
    kind: 'repeat',
    stepType: 'repeat',
    endCondition: 'iterations',
    endValue: null,
    iterations,
    steps,
  });
}

function row(steps: GarminWorkoutStep[], overrides: Partial<ImportedWorkoutRow> = {}) {
  const value: ImportedWorkoutRow = {
    workoutKey: 'w1',
    name: 'Track 6x800',
    sport: 'running',
    description: null,
    estimatedDurationS: null,
    estimatedDistanceM: null,
    updatedDate: null,
    steps,
    ...overrides,
  };
  return value;
}

/** The one plain step a single-step workout converts to. */
function only(garmin: GarminWorkoutStep) {
  const { input, warnings } = convertGarminWorkout(row([garmin]));
  const first = input.blocks[0];
  if (first?.kind !== 'step') throw new Error('expected a plain step');
  const converted: WorkoutStep = {
    stepType: first.stepType,
    notes: first.notes,
    duration: first.duration,
    target: first.target,
  };
  return { step: converted, warnings };
}

const WARMUP = step({ stepType: 'warmup', endCondition: 'lap.button', endValue: null });
const RECOVERY = step({ stepType: 'recovery', endValue: 120 });
const COOLDOWN = step({ stepType: 'cooldown', endCondition: 'distance', endValue: 1000 });

const OPEN = { kind: 'open' } as const;

describe('convertGarminWorkout (design D6)', () => {
  it('spec "Repeat of three steps": keeps every child of a repeat and warns about nothing', () => {
    const work = step({
      endCondition: 'distance',
      endValue: 800,
      targetType: 'heart.rate.zone',
      targetLow: 168.4,
      targetHigh: 150,
    });
    const rest = step({ stepType: 'rest', endValue: 30 });
    const result = convertGarminWorkout(
      row([WARMUP, repeat(6, [work, RECOVERY, rest]), COOLDOWN], { description: 'Track day' }),
    );

    expect(result.warnings).toEqual([]);
    expect(result.input).toEqual({
      name: 'Track 6x800',
      sport: 'running',
      notes: 'Track day',
      blocks: [
        { kind: 'step', stepType: 'warmup', notes: '', duration: OPEN, target: OPEN },
        {
          kind: 'repeat',
          repeatCount: 6,
          steps: [
            {
              stepType: 'active',
              notes: '',
              duration: { kind: 'distance', metres: 800 },
              target: { kind: 'heart_rate', lowBpm: 150, highBpm: 168 },
            },
            {
              stepType: 'recovery',
              notes: '',
              duration: { kind: 'time', seconds: 120 },
              target: OPEN,
            },
            { stepType: 'rest', notes: '', duration: { kind: 'time', seconds: 30 }, target: OPEN },
          ],
        },
        {
          kind: 'step',
          stepType: 'cooldown',
          notes: '',
          duration: { kind: 'distance', metres: 1000 },
          target: OPEN,
        },
      ],
    });
    expect(() => encodeWorkout(result.input)).not.toThrow();
  });

  it('maps Garmin step types, treating interval and unknown keys as active', () => {
    const types: Array<[string | null, WorkoutStep['stepType']]> = [
      ['warmup', 'warmup'],
      ['interval', 'active'],
      ['active', 'active'],
      ['recovery', 'recovery'],
      ['rest', 'rest'],
      ['cooldown', 'cooldown'],
      ['other', 'other'],
      ['main', 'active'],
      [null, 'active'],
    ];
    for (const [stepType, expected] of types) {
      const result = only(step({ stepType }));
      expect(result.step.stepType, String(stepType)).toBe(expected);
      expect(result.warnings).toEqual([]);
    }
  });

  it('keeps time, distance, lap button and calories end conditions', () => {
    expect(only(step({ endCondition: 'time', endValue: 89.6 }))).toEqual({
      step: expect.objectContaining({ duration: { kind: 'time', seconds: 90 } }) as unknown,
      warnings: [],
    });
    expect(only(step({ endCondition: 'distance', endValue: 1609.3 })).step.duration).toEqual({
      kind: 'distance',
      metres: 1609,
    });
    expect(only(step({ endCondition: 'lap.button', endValue: null })).step.duration).toEqual(OPEN);
    const calories = only(step({ endCondition: 'calories', endValue: 300 }));
    expect(calories.step.duration).toEqual({ kind: 'calories', kcal: 300 });
    expect(calories.warnings).toEqual([]);
    expect(only(step({ endCondition: null, endValue: null }))).toEqual({
      step: expect.objectContaining({ duration: OPEN }) as unknown,
      warnings: [],
    });
  });

  it('falls back to the lap button for end conditions it cannot keep, and says why', () => {
    const cases: Array<[Partial<GarminWorkoutStep>, string]> = [
      [
        { endCondition: 'heart.rate', endValue: 150 },
        'Step 1 ends on a heart rate, but the import did not keep whether it is above or below, so it now ends when you press Lap.',
      ],
      [
        { endCondition: 'fixed.rest', endValue: 60 },
        'Step 1 ends on fixed rest, which the editor cannot keep, so it now ends when you press Lap.',
      ],
      [
        { endCondition: 'time', endValue: null },
        'Step 1 ends on time without a usable value, so it now ends when you press Lap.',
      ],
      [
        { endCondition: 'time', endValue: 0.4 },
        'Step 1 ends on time without a usable value, so it now ends when you press Lap.',
      ],
      [
        { endCondition: 'time', endValue: 86_401 },
        'Step 1 ends on time without a usable value, so it now ends when you press Lap.',
      ],
      [
        { endCondition: 'distance', endValue: 1_000_001 },
        'Step 1 ends on distance without a usable value, so it now ends when you press Lap.',
      ],
      [
        { endCondition: 'calories', endValue: 10_000 },
        'Step 1 ends on calories without a usable value, so it now ends when you press Lap.',
      ],
    ];
    for (const [overrides, warning] of cases) {
      const result = only(step(overrides));
      expect(result.step.duration, warning).toEqual(OPEN);
      expect(result.warnings).toEqual([warning]);
    }
    expect(only(step({ endCondition: 'time', endValue: 86_400 })).step.duration).toEqual({
      kind: 'time',
      seconds: 86_400,
    });
  });

  it('keeps pace, cadence and heart-rate targets', () => {
    const pace = only(step({ targetType: 'pace.zone', targetLow: 4, targetHigh: 3.2 }));
    expect(pace.step.target).toEqual({
      kind: 'pace',
      fastSecondsPerKm: 250,
      slowSecondsPerKm: 313,
    });
    expect(pace.warnings).toEqual([]);
    const cadence = only(step({ targetType: 'cadence', targetLow: 180.2, targetHigh: 170 }));
    expect(cadence.step.target).toEqual({ kind: 'cadence', low: 170, high: 180 });
    expect(cadence.warnings).toEqual([]);
    const hr = only(step({ targetType: 'heart.rate.zone', targetLow: 140, targetHigh: 155 }));
    expect(hr.step.target).toEqual({ kind: 'heart_rate', lowBpm: 140, highBpm: 155 });
    expect(only(step({ targetType: null })).step.target).toEqual(OPEN);
    expect(only(step({ targetType: 'no.target', targetLow: 3 })).warnings).toEqual([]);
  });

  it('drops targets it cannot keep, and says why', () => {
    const cases: Array<[Partial<GarminWorkoutStep>, string]> = [
      [
        { targetType: 'power.zone', targetLow: 200, targetHigh: 250 },
        'Step 1 has a power zone target, which the editor cannot keep, so it now has no target.',
      ],
      [
        { targetType: 'speed.zone', targetLow: 5, targetHigh: 6 },
        'Step 1 has a speed zone target, which the editor cannot keep, so it now has no target.',
      ],
      [
        { targetType: 'heart.rate.zone', targetLow: null, targetHigh: 160 },
        'Step 1 has a heart rate zone target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'heart.rate.zone', targetLow: 39, targetHigh: 160 },
        'Step 1 has a heart rate zone target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'heart.rate.zone', targetLow: 150, targetHigh: 241 },
        'Step 1 has a heart rate zone target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'pace.zone', targetLow: 0, targetHigh: 3 },
        'Step 1 has a pace zone target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'pace.zone', targetLow: 0.2, targetHigh: 3 },
        'Step 1 has a pace zone target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'pace.zone', targetLow: 3, targetHigh: 17 },
        'Step 1 has a pace zone target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'cadence', targetLow: 170, targetHigh: 301 },
        'Step 1 has a cadence target without usable values, so it now has no target.',
      ],
      [
        { targetType: 'cadence', targetLow: 0.4, targetHigh: 90 },
        'Step 1 has a cadence target without usable values, so it now has no target.',
      ],
    ];
    for (const [overrides, warning] of cases) {
      const result = only(step(overrides));
      expect(result.step.target, warning).toEqual(OPEN);
      expect(result.warnings).toEqual([warning]);
    }
    const edges = only(
      step({ targetType: 'pace.zone', targetLow: 1000 / 3600, targetHigh: 1000 / 60 }),
    );
    expect(edges.step.target).toEqual({
      kind: 'pace',
      fastSecondsPerKm: 60,
      slowSecondsPerKm: 3600,
    });
    const hrEdges = only(step({ targetType: 'heart.rate.zone', targetLow: 40, targetHigh: 240 }));
    expect(hrEdges.step.target).toEqual({ kind: 'heart_rate', lowBpm: 40, highBpm: 240 });
    const cadenceEdges = only(step({ targetType: 'cadence', targetLow: 1, targetHigh: 300 }));
    expect(cadenceEdges.step.target).toEqual({ kind: 'cadence', low: 1, high: 300 });
  });

  it('reads the repeat count and fixes counts the watch cannot run', () => {
    const counts: Array<[GarminWorkoutStep, number, string[]]> = [
      [repeat(4, [step()]), 4, []],
      [repeat(1, [step()]), 1, []],
      [{ ...repeat(null, [step()]), endValue: 3 }, 3, []],
      [{ ...repeat(5, [step()]), endValue: 3 }, 5, []],
      [
        { ...repeat(null, [step()]), endCondition: 'time', endValue: 3 },
        1,
        ['Step 1 does not say how many times it repeats, so it runs once.'],
      ],
      [repeat(99, [step()]), 99, []],
      [repeat(0, [step()]), 1, ['Step 1 does not say how many times it repeats, so it runs once.']],
      [
        repeat(null, [step()]),
        1,
        ['Step 1 does not say how many times it repeats, so it runs once.'],
      ],
      [
        repeat(100, [step()]),
        99,
        [
          'Step 1 repeats 100 times; a watch repeat runs at most 99 times, so it now runs 99 times.',
        ],
      ],
    ];
    for (const [garmin, expected, warnings] of counts) {
      const result = convertGarminWorkout(row([garmin]));
      const block = result.input.blocks[0];
      expect(block?.kind === 'repeat' ? block.repeatCount : null).toBe(expected);
      expect(result.warnings).toEqual(warnings);
    }
  });

  it('flattens a repeat inside a repeat and leaves out an empty repeat, with warnings', () => {
    const inner = repeat(3, [step({ endValue: 60 }), RECOVERY]);
    const result = convertGarminWorkout(
      row([repeat(2, [step({ endValue: 240 }), inner]), repeat(2, []), COOLDOWN]),
    );
    expect(result.input.blocks.map((b) => b.kind)).toEqual(['repeat', 'step']);
    const outer = result.input.blocks[0];
    expect(outer?.kind === 'repeat' ? outer.steps.map((s) => s.duration) : null).toEqual([
      { kind: 'time', seconds: 240 },
      { kind: 'time', seconds: 60 },
      { kind: 'time', seconds: 120 },
    ]);
    expect(result.warnings).toEqual([
      'Step 1.2 is a repeat inside a repeat, which the editor cannot keep, so its steps were added once.',
      'Step 2 is a repeat with no steps, so it was left out.',
    ]);
  });

  it('names the inner step of a flattened repeat when it cannot be kept', () => {
    const inner = repeat(2, [step({ endCondition: 'heart.rate', endValue: 120 })]);
    const { warnings } = convertGarminWorkout(row([repeat(2, [inner])]));
    expect(warnings).toEqual([
      'Step 1.1 is a repeat inside a repeat, which the editor cannot keep, so its steps were added once.',
      'Step 1.1.1 ends on a heart rate, but the import did not keep whether it is above or below, so it now ends when you press Lap.',
    ]);
  });

  it('keeps workout notes and cuts them to 512 characters', () => {
    expect(convertGarminWorkout(row([step()])).input.notes).toBe('');
    const exact = '🏃'.repeat(512);
    const kept = convertGarminWorkout(row([step()], { description: exact }));
    expect(kept.input.notes).toBe(exact);
    expect(kept.warnings).toEqual([]);
    const cut = convertGarminWorkout(row([step()], { description: `${exact}x` }));
    expect(cut.input.notes).toBe(exact);
    expect(cut.warnings).toEqual([
      'The workout notes are longer than 512 characters, so they were cut.',
    ]);
    expect(() => encodeWorkout(cut.input)).not.toThrow();
  });

  it('warns when the workout needs more than 20 watch steps, or has none', () => {
    const blocks = Array.from({ length: 7 }, () => repeat(2, [step(), RECOVERY]));
    const { warnings } = convertGarminWorkout(row(blocks));
    expect(warnings).toEqual([
      'This workout needs 21 watch steps; a watch workout holds at most 20. Remove steps before sending.',
    ]);
    const fits = Array.from({ length: 6 }, () => repeat(2, [step(), RECOVERY]));
    expect(convertGarminWorkout(row([WARMUP, ...fits, COOLDOWN])).warnings).toEqual([]);
    expect(convertGarminWorkout(row([])).warnings).toEqual([
      'This workout has no steps the editor can use.',
    ]);
  });

  it('makes a watch-safe name and maps Garmin sport keys', () => {
    const plain = [repeat(2, [step(), RECOVERY])];
    const accented = convertGarminWorkout(row(plain, { name: '  Côte   hill repeats long  ' }));
    expect(accented.input.name).toBe('Cote hill repea');
    expect(accented.warnings).toEqual([
      'The name was changed to "Cote hill repea" to fit the watch (up to 15 plain characters).',
    ]);
    expect(convertGarminWorkout(row(plain, { name: ' Tempo ' })).warnings).toEqual([]);
    expect(convertGarminWorkout(row(plain, { name: '日本' })).input.name).toBe('Workout');
    const long = convertGarminWorkout(row(plain, { name: 'Long run 10 km easy' }));
    expect(long.input.name).toBe('Long run 10 km');

    const sports: Array<[string | null, string]> = [
      ['trail_running', 'running'],
      ['road_biking', 'cycling'],
      ['indoor_cycling', 'cycling'],
      ['lap_swimming', 'swimming'],
      ['walking', 'walking'],
      ['hiking', 'hiking'],
      [null, 'generic'],
      ['other', 'generic'],
      ['Running', 'running'],
    ];
    for (const [key, expected] of sports) {
      const result = convertGarminWorkout(row(plain, { sport: key }));
      expect(result.input.sport, String(key)).toBe(expected);
      expect(result.warnings, String(key)).toEqual([]);
    }
    expect(convertGarminWorkout(row(plain, { sport: 'yoga' })).warnings).toEqual([
      'The Garmin sport "yoga" is not in the editor, so it was set to Other sport.',
    ]);
  });
});

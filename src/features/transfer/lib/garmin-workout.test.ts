import { describe, expect, it } from 'vitest';

import type { GarminWorkoutStep } from '../../../ipc/bindings/GarminWorkoutStep';
import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { convertGarminWorkout } from './garmin-workout';
import { encodeWorkout } from './workout';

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

const WARMUP = step({ stepType: 'warmup', endValue: 600 });
const COOLDOWN = step({ stepType: 'cooldown', endCondition: 'distance', endValue: 1000 });
const RECOVERY = step({ stepType: 'recovery', endValue: 120 });

describe('convertGarminWorkout', () => {
  it('maps warm-up, a heart-rate repeat and cool-down into the builder form', () => {
    const work = step({
      endCondition: 'distance',
      endValue: 800,
      targetType: 'heart.rate.zone',
      targetLow: 168.4,
      targetHigh: 150,
    });
    const result = convertGarminWorkout(row([WARMUP, repeat(6, [work, RECOVERY]), COOLDOWN]));

    expect(result.warnings).toEqual([]);
    expect(result.draft).toEqual({
      name: 'Track 6x800',
      sport: 'running',
      hasWarmup: true,
      warmup: { mode: 'time', minutes: 10, metres: 1000 },
      repeats: [
        {
          id: 1,
          repeats: 6,
          workDuration: { mode: 'distance', minutes: 5, metres: 800 },
          restDuration: { mode: 'time', minutes: 2, metres: 1000 },
          targetMode: 'heart_rate',
          hrLow: 150,
          hrHigh: 168,
          paceFastSecPerKm: 255,
          paceSlowSecPerKm: 280,
        },
      ],
      hasCooldown: true,
      cooldown: { mode: 'distance', minutes: 5, metres: 1000 },
    });
    expect(result.input).toEqual({
      name: 'Track 6x800',
      sport: 'running',
      blocks: [
        {
          kind: 'step',
          label: 'Warm up',
          intensity: 'warmup',
          duration: { kind: 'time', seconds: 600 },
          target: { kind: 'open' },
        },
        {
          kind: 'repeat',
          repeatCount: 6,
          work: {
            duration: { kind: 'distance', metres: 800 },
            target: { kind: 'heart_rate', lowBpm: 150, highBpm: 168 },
          },
          rest: { duration: { kind: 'time', seconds: 120 }, target: { kind: 'open' } },
        },
        {
          kind: 'step',
          label: 'Cool down',
          intensity: 'cooldown',
          duration: { kind: 'distance', metres: 1000 },
          target: { kind: 'open' },
        },
      ],
    });
    expect(() => encodeWorkout(result.input)).not.toThrow();
  });

  it('turns a pace range in metres per second into seconds per km', () => {
    const work = step({ targetType: 'pace.zone', targetLow: 4, targetHigh: 3.2 });
    const { draft, warnings } = convertGarminWorkout(row([repeat(3, [work, RECOVERY])]));
    expect(warnings).toEqual([]);
    expect(draft.repeats[0]).toMatchObject({
      targetMode: 'pace',
      paceFastSecPerKm: 250,
      paceSlowSecPerKm: 313,
    });
  });

  it('pairs a plain work step with the recovery after it, and adds a rest when none follows', () => {
    const lone = step({ endValue: 60 });
    const { draft, warnings } = convertGarminWorkout(
      row([step({ endValue: 240 }), RECOVERY, lone, COOLDOWN]),
    );
    expect(draft.repeats.map((r) => [r.id, r.repeats, r.workDuration.minutes])).toEqual([
      [1, 1, 4],
      [2, 1, 1],
    ]);
    expect(draft.repeats[0]?.restDuration).toEqual({ mode: 'time', minutes: 2, metres: 1000 });
    expect(draft.repeats[1]?.restDuration).toEqual({ mode: 'time', minutes: 1, metres: 200 });
    expect(warnings).toEqual(['Step 3 has no recovery after it, so a 1-minute rest was added.']);
  });

  it('adds a rest at the very end when the last step is work', () => {
    const { draft, warnings } = convertGarminWorkout(row([step()]));
    expect(draft.repeats).toHaveLength(1);
    expect(warnings).toEqual(['Step 1 has no recovery after it, so a 1-minute rest was added.']);
  });

  it('reads the repeat count from the end value and defaults a missing count to one', () => {
    const byValue = step({ ...repeat(null, [step(), RECOVERY]), endValue: 4 });
    expect(convertGarminWorkout(row([byValue])).draft.repeats[0]?.repeats).toBe(4);
    const byOther = step({
      ...repeat(null, [step(), RECOVERY]),
      endCondition: 'time',
      endValue: 4,
    });
    const missing = convertGarminWorkout(row([byOther]));
    expect(missing.draft.repeats[0]?.repeats).toBe(1);
    expect(missing.warnings).toEqual([
      'Step 1 does not say how many times it repeats, so it runs once.',
    ]);
    expect(convertGarminWorkout(row([repeat(0, [step(), RECOVERY])])).warnings).toHaveLength(1);
    expect(convertGarminWorkout(row([repeat(1, [step(), RECOVERY])])).warnings).toEqual([]);
  });

  it('explains every part of a repeat that the builder cannot hold', () => {
    const inner = repeat(2, [step(), RECOVERY]);
    const { draft, warnings } = convertGarminWorkout(
      row([repeat(5, [RECOVERY, step({ endValue: 90 }), inner, step(), step()])]),
    );
    expect(draft.repeats[0]).toMatchObject({
      repeats: 5,
      workDuration: { mode: 'time', minutes: 1.5 },
      restDuration: { mode: 'time', minutes: 2 },
    });
    expect(warnings).toEqual([
      'Step 1 holds a repeat inside a repeat, which the builder cannot send, so the inner repeat was left out.',
      'Step 1 has 4 steps inside; the builder keeps one work and one rest step, so 2 were left out.',
      'Step 1.2 lasts 1:30. The builder shows whole minutes, so editing it rounds the time.',
    ]);
  });

  it('adds a rest to a repeat without recovery and skips a repeat without work', () => {
    const noRest = convertGarminWorkout(row([repeat(2, [step()])]));
    expect(noRest.draft.repeats[0]?.restDuration).toEqual({
      mode: 'time',
      minutes: 1,
      metres: 200,
    });
    expect(noRest.warnings).toEqual(['Step 1 has no recovery step, so a 1-minute rest was added.']);
    const noWork = convertGarminWorkout(row([repeat(2, [RECOVERY])]));
    expect(noWork.draft.repeats).toEqual([]);
    expect(noWork.warnings).toEqual([
      'Step 1 has no work step, so it was left out.',
      'This workout has no steps the builder can use.',
    ]);
  });

  it('falls back to five minutes for a lap-button or missing length', () => {
    const { draft, warnings } = convertGarminWorkout(
      row([
        step({ stepType: 'warmup', endCondition: 'lap.button', endValue: null }),
        repeat(2, [step({ endCondition: 'distance', endValue: 0 }), RECOVERY]),
        step({ stepType: 'cooldown', endCondition: 'time', endValue: null }),
      ]),
    );
    expect(draft.warmup).toEqual({ mode: 'time', minutes: 5, metres: 1000 });
    expect(draft.repeats[0]?.workDuration).toEqual({ mode: 'time', minutes: 5, metres: 1000 });
    expect(draft.cooldown).toEqual({ mode: 'time', minutes: 5, metres: 1000 });
    expect(warnings).toEqual([
      'Step 1 ends when you press Lap, which the builder cannot send, so it was set to 5 minutes.',
      'Step 2.1 has no time or distance, so it was set to 5 minutes.',
      'Step 3 has no time or distance, so it was set to 5 minutes.',
    ]);
  });

  it('drops targets it cannot send and says why', () => {
    const { draft, warnings } = convertGarminWorkout(
      row([
        step({
          stepType: 'warmup',
          targetType: 'heart.rate.zone',
          targetLow: 120,
          targetHigh: 140,
        }),
        repeat(2, [step({ targetType: 'power.zone', targetLow: 200, targetHigh: 250 }), RECOVERY]),
        repeat(2, [
          step({ targetType: 'heart.rate.zone', targetLow: 3, targetHigh: null }),
          RECOVERY,
        ]),
        repeat(2, [step({ targetType: 'pace.zone', targetLow: 0, targetHigh: 3 }), RECOVERY]),
        repeat(2, [step(), step({ stepType: 'rest', targetType: 'cadence' })]),
        repeat(2, [step({ targetType: null }), RECOVERY]),
      ]),
    );
    expect(draft.repeats.map((r) => r.targetMode)).toEqual([
      'open',
      'open',
      'open',
      'open',
      'open',
    ]);
    expect(warnings).toEqual([
      'Step 1 has a target, but the builder keeps targets on work steps only, so it was dropped.',
      'Step 2.1 has a power zone target, which the builder cannot send, so it now has no target.',
      'Step 3.1 has a heart rate zone target without bpm values, so it now has no target.',
      'Step 4.1 has a pace zone target without pace values, so it now has no target.',
      'Step 5.2 has a target, but the builder keeps targets on work steps only, so it was dropped.',
    ]);
  });

  it('keeps one warm-up first and one cool-down last', () => {
    const { draft, warnings } = convertGarminWorkout(
      row([
        WARMUP,
        COOLDOWN,
        repeat(2, [step(), RECOVERY]),
        WARMUP,
        step({ stepType: 'cooldown', endValue: 60 }),
        RECOVERY,
        step(),
        RECOVERY,
      ]),
    );
    expect(draft.hasWarmup && draft.hasCooldown).toBe(true);
    expect(draft.cooldown).toEqual({ mode: 'distance', minutes: 5, metres: 1000 });
    expect(draft.repeats).toHaveLength(2);
    expect(warnings).toEqual([
      'The cool-down (Step 2) was moved to the end, because the builder keeps it last.',
      'Step 4 is an extra warm-up; the builder has one warm-up at the start, so it was left out.',
      'Step 5 is an extra cool-down, so it was left out.',
      'Step 6 is a rest with no work step before it, so it was left out.',
    ]);
  });

  it('treats a warm-up after the first interval as an extra warm-up', () => {
    const { draft, warnings } = convertGarminWorkout(row([step(), RECOVERY, WARMUP]));
    expect(draft.hasWarmup).toBe(false);
    expect(warnings).toEqual([
      'Step 3 is an extra warm-up; the builder has one warm-up at the start, so it was left out.',
    ]);
  });

  it('warns when the workout needs more than 20 watch steps', () => {
    const blocks = Array.from({ length: 7 }, () => repeat(2, [step(), RECOVERY]));
    const { warnings } = convertGarminWorkout(row(blocks));
    expect(warnings).toEqual([
      'This workout needs 21 watch steps; a watch workout holds at most 20. Remove blocks before sending.',
    ]);
    const fits = Array.from({ length: 6 }, () => repeat(2, [step(), RECOVERY]));
    expect(convertGarminWorkout(row([WARMUP, ...fits, COOLDOWN])).warnings).toEqual([]);
  });

  it('makes a watch-safe name and maps Garmin sport keys', () => {
    const plain = [repeat(2, [step(), RECOVERY])];
    const accented = convertGarminWorkout(row(plain, { name: '  Côte   hill repeats long  ' }));
    expect(accented.draft.name).toBe('Cote hill repea');
    expect(accented.warnings).toEqual([
      'The name was changed to "Cote hill repea" to fit the watch (up to 15 plain characters).',
    ]);
    expect(convertGarminWorkout(row(plain, { name: ' Tempo ' })).warnings).toEqual([]);
    const empty = convertGarminWorkout(row(plain, { name: '日本' }));
    expect(empty.draft.name).toBe('Workout');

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
      'The Garmin sport "yoga" is not in the builder, so it was set to Other sport.',
    ]);
  });

  it('adds a rest to a work step followed by more work, and pairs the next rest', () => {
    const { draft, warnings } = convertGarminWorkout(
      row([step({ endValue: 120 }), step({ endValue: 180 }), RECOVERY]),
    );
    expect(draft.repeats.map((r) => r.restDuration.minutes)).toEqual([1, 2]);
    expect(warnings).toEqual(['Step 1 has no recovery after it, so a 1-minute rest was added.']);
  });

  it('counts a single left-out step and steps that end any other way', () => {
    const { draft, warnings } = convertGarminWorkout(
      row([repeat(2, [step({ endCondition: 'calories', endValue: 300 }), step()])]),
    );
    expect(draft.repeats[0]?.workDuration).toEqual({ mode: 'time', minutes: 5, metres: 1000 });
    expect(warnings).toEqual([
      'Step 1 has 2 steps inside; the builder keeps one work and one rest step, so 1 was left out.',
      'Step 1 has no recovery step, so a 1-minute rest was added.',
      'Step 1.1 has no time or distance, so it was set to 5 minutes.',
    ]);
  });

  it('drops a space left at the end of a shortened name', () => {
    const { draft } = convertGarminWorkout(
      row([repeat(2, [step(), RECOVERY])], { name: 'Long run 10 km easy' }),
    );
    expect(draft.name).toBe('Long run 10 km');
  });
});

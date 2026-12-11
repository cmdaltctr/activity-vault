import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, test } from 'vitest';

import {
  countWorkoutSteps,
  encodeWorkout,
  MAX_WORKOUT_STEPS,
  stepTypeLabel,
  WORKOUT_MANUFACTURER,
  WORKOUT_PRODUCT,
  type WorkoutBlock,
  type WorkoutDuration,
  type WorkoutFitIdentity,
  type WorkoutInput,
  type WorkoutSport,
  type WorkoutStep,
  type WorkoutStepType,
  type WorkoutTarget,
} from './workout';

interface DecodedStep {
  messageIndex?: number;
  wktStepName?: string;
  notes?: string;
  intensity?: string;
  durationType?: string;
  durationValue?: number;
  targetType?: string;
  targetValue?: number;
  customTargetValueLow?: number;
  customTargetValueHigh?: number;
}

interface DecodedWorkout {
  wktName?: string;
  wktDescription?: string;
  sport?: string;
  numValidSteps?: number;
}

interface DecodedFileId {
  type?: string;
  manufacturer?: string;
  product?: number;
  serialNumber?: number;
  timeCreated?: number;
}

function decode(bytes: Uint8Array) {
  const stream = Stream.fromByteArray(bytes);
  expect(Decoder.isFIT(stream)).toBe(true);
  const decoder = new Decoder(stream);
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read({ convertDateTimesToDates: false }) as {
    messages: {
      fileIdMesgs?: DecodedFileId[];
      workoutMesgs?: DecodedWorkout[];
      workoutStepMesgs?: DecodedStep[];
    };
    errors: unknown[];
  };
  expect(errors).toEqual([]);
  return {
    fileId: messages.fileIdMesgs?.[0],
    workout: messages.workoutMesgs?.[0],
    steps: messages.workoutStepMesgs ?? [],
  };
}

function step(overrides: Partial<WorkoutStep> = {}): WorkoutStep {
  return {
    stepType: 'active',
    notes: '',
    duration: { kind: 'time', seconds: 300 },
    target: { kind: 'open' },
    ...overrides,
  };
}

function block(overrides: Partial<WorkoutStep> = {}): WorkoutBlock {
  return { kind: 'step', ...step(overrides) };
}

function input(blocks: WorkoutBlock[], overrides: Partial<WorkoutInput> = {}): WorkoutInput {
  return { name: 'Test', sport: 'running', notes: '', blocks, ...overrides };
}

/** Encodes one step and returns its decoded FIT message. */
function encodeOne(overrides: Partial<WorkoutStep>, sport: WorkoutSport = 'running'): DecodedStep {
  const { steps } = decode(encodeWorkout(input([block(overrides)], { sport })));
  expect(steps).toHaveLength(1);
  return steps[0] ?? {};
}

describe('encodeWorkout (design D2, spec "Send workout")', () => {
  test('spec "Interval workout": warm-up, 5 x (Run, Recover), cool-down decode the same', () => {
    const blocks: WorkoutBlock[] = [
      block({ stepType: 'warmup', duration: { kind: 'time', seconds: 600 } }),
      {
        kind: 'repeat',
        repeatCount: 5,
        steps: [
          step({ duration: { kind: 'time', seconds: 180 } }),
          step({ stepType: 'recovery', duration: { kind: 'time', seconds: 120 } }),
        ],
      },
      block({ stepType: 'cooldown', duration: { kind: 'time', seconds: 600 } }),
    ];
    expect(countWorkoutSteps(blocks)).toBe(5);
    const { fileId, workout, steps } = decode(
      encodeWorkout(input(blocks, { name: '5x3 Intervals' })),
    );
    expect(fileId?.type).toBe('workout');
    expect(workout).toMatchObject({ wktName: '5x3 Intervals', sport: 'running', numValidSteps: 5 });
    expect(workout?.wktDescription).toBeUndefined();
    expect(steps.map((s) => s.messageIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(steps.map((s) => [s.wktStepName, s.intensity, s.durationType, s.durationValue])).toEqual(
      [
        ['Warm up', 'warmup', 'time', 600_000],
        ['Run', 'active', 'time', 180_000],
        ['Recover', 'recovery', 'time', 120_000],
        [undefined, undefined, 'repeatUntilStepsCmplt', 1],
        ['Cool down', 'cooldown', 'time', 600_000],
      ],
    );
    expect(steps[3]).toMatchObject({ targetType: 'open', targetValue: 5 });
  });

  test.each<[WorkoutDuration, string, number]>([
    [{ kind: 'time', seconds: 90 }, 'time', 90_000],
    [{ kind: 'distance', metres: 400 }, 'distance', 40_000],
    [{ kind: 'open' }, 'open', 0],
    [{ kind: 'calories', kcal: 250 }, 'calories', 250],
    [{ kind: 'heart_rate_above', bpm: 150 }, 'hrGreaterThan', 250],
    [{ kind: 'heart_rate_below', bpm: 120 }, 'hrLessThan', 220],
  ])('writes duration %o as %s %d', (duration, durationType, durationValue) => {
    expect(encodeOne({ duration })).toMatchObject({ durationType, durationValue });
  });

  test.each<[WorkoutTarget, Omit<DecodedStep, 'messageIndex'>]>([
    [{ kind: 'open' }, { targetType: 'open', targetValue: 0 }],
    [
      { kind: 'pace', fastSecondsPerKm: 330, slowSecondsPerKm: 360 },
      {
        targetType: 'speed',
        targetValue: 0,
        customTargetValueLow: 2778,
        customTargetValueHigh: 3030,
      },
    ],
    [
      { kind: 'cadence', low: 170, high: 180 },
      {
        targetType: 'cadence',
        targetValue: 0,
        customTargetValueLow: 170,
        customTargetValueHigh: 180,
      },
    ],
    [
      { kind: 'heart_rate_zone', zone: 3 },
      { targetType: 'heartRate', targetValue: 3 },
    ],
    [
      { kind: 'heart_rate', lowBpm: 140, highBpm: 155 },
      {
        targetType: 'heartRate',
        targetValue: 0,
        customTargetValueLow: 240,
        customTargetValueHigh: 255,
      },
    ],
  ])('writes target %o', (target, expected) => {
    const decoded = encodeOne({ target });
    expect(decoded).toMatchObject(expected);
    if (expected.customTargetValueLow === undefined) {
      expect(decoded.customTargetValueLow).toBeUndefined();
      expect(decoded.customTargetValueHigh).toBeUndefined();
    }
  });

  test.each<[WorkoutStepType, string, string]>([
    ['warmup', 'warmup', 'Warm up'],
    ['active', 'active', 'Bike'],
    ['recovery', 'recovery', 'Recover'],
    ['rest', 'rest', 'Rest'],
    ['cooldown', 'cooldown', 'Cool down'],
    ['other', 'other', 'Other'],
  ])('writes step type %s as intensity %s named %s', (stepType, intensity, name) => {
    expect(encodeOne({ stepType }, 'cycling')).toMatchObject({ intensity, wktStepName: name });
  });

  test('names the active step after the sport', () => {
    const labels: Array<[WorkoutSport, string]> = [
      ['running', 'Run'],
      ['cycling', 'Bike'],
      ['walking', 'Walk'],
      ['hiking', 'Hike'],
      ['swimming', 'Swim'],
      ['generic', 'Active'],
    ];
    for (const [sport, label] of labels) {
      expect(stepTypeLabel('active', sport)).toBe(label);
      expect(encodeOne({}, sport).wktStepName).toBe(label);
    }
    expect(stepTypeLabel('warmup', 'running')).toBe('Warm up');
    expect(stepTypeLabel('recovery', 'swimming')).toBe('Recover');
    expect(stepTypeLabel('rest', 'hiking')).toBe('Rest');
    expect(stepTypeLabel('cooldown', 'walking')).toBe('Cool down');
    expect(stepTypeLabel('other', 'generic')).toBe('Other');
  });

  test('writes a repeat of one step and of three steps after their first child', () => {
    const blocks: WorkoutBlock[] = [
      block({ stepType: 'warmup' }),
      { kind: 'repeat', repeatCount: 1, steps: [step({ duration: { kind: 'open' } })] },
      {
        kind: 'repeat',
        repeatCount: 3,
        steps: [
          step({ duration: { kind: 'distance', metres: 800 } }),
          step({ stepType: 'recovery' }),
          step({ stepType: 'rest', duration: { kind: 'time', seconds: 30 } }),
        ],
      },
    ];
    expect(countWorkoutSteps(blocks)).toBe(7);
    const { workout, steps } = decode(encodeWorkout(input(blocks)));
    expect(workout?.numValidSteps).toBe(7);
    expect(steps.map((s) => [s.messageIndex, s.intensity, s.durationType])).toEqual([
      [0, 'warmup', 'time'],
      [1, 'active', 'open'],
      [2, undefined, 'repeatUntilStepsCmplt'],
      [3, 'active', 'distance'],
      [4, 'recovery', 'time'],
      [5, 'rest', 'time'],
      [6, undefined, 'repeatUntilStepsCmplt'],
    ]);
    expect(steps[2]).toMatchObject({ durationValue: 1, targetType: 'open', targetValue: 1 });
    expect(steps[6]).toMatchObject({ durationValue: 3, targetType: 'open', targetValue: 3 });
    expect(steps[2]?.wktStepName).toBeUndefined();
  });

  test('spec "Step notes reach FIT file": writes step and workout notes, leaves out empty ones', () => {
    const blocks = [block({ notes: 'Keep it easy' }), block()];
    const { workout, steps } = decode(encodeWorkout(input(blocks, { notes: 'Hill day' })));
    expect(workout?.wktDescription).toBe('Hill day');
    expect(steps[0]?.notes).toBe('Keep it easy');
    expect(steps[1]?.notes).toBeUndefined();
  });

  test('leaves the notes fields out of the FIT definitions when notes are empty', () => {
    const fieldsOf = (bytes: Uint8Array) => {
      const fields = new Map<number, Set<number>>();
      new Decoder(Stream.fromByteArray(bytes)).read({
        mesgDefinitionListener: (definition) => {
          const set = fields.get(definition.globalMessageNumber) ?? new Set<number>();
          for (const field of definition.fieldDefinitions) set.add(field.fieldDefinitionNumber);
          fields.set(definition.globalMessageNumber, set);
        },
      });
      return fields;
    };
    const WORKOUT = 26;
    const WORKOUT_STEP = 27;
    const WKT_DESCRIPTION = 17;
    const NOTES = 8;
    const empty = fieldsOf(encodeWorkout(input([block()])));
    expect(empty.get(WORKOUT)?.has(WKT_DESCRIPTION)).toBe(false);
    expect(empty.get(WORKOUT_STEP)?.has(NOTES)).toBe(false);
    const filled = fieldsOf(encodeWorkout(input([block({ notes: 'x' })], { notes: 'y' })));
    expect(filled.get(WORKOUT)?.has(WKT_DESCRIPTION)).toBe(true);
    expect(filled.get(WORKOUT_STEP)?.has(NOTES)).toBe(true);
  });

  test('cuts notes to 254 UTF-8 bytes on a character boundary', () => {
    const euros = '€'.repeat(200); // 600 bytes; 84 characters fit in 252 bytes
    const exact = `${'a'.repeat(252)}é`; // exactly 254 bytes
    const over = `${'a'.repeat(253)}éb`; // é would end at byte 255
    const blocks = [block({ notes: euros }), block({ notes: exact.slice(0, 200) })];
    const first = decode(encodeWorkout(input(blocks, { notes: exact })));
    expect(first.steps[0]?.notes).toBe('€'.repeat(84));
    expect(first.steps[1]?.notes).toBe('a'.repeat(200));
    expect(first.workout?.wktDescription).toBe(exact);
    const second = decode(encodeWorkout(input(blocks, { notes: over })));
    expect(second.workout?.wktDescription).toBe('a'.repeat(253));
  });

  test('counts notes limits in characters, not bytes', () => {
    const emoji = '🏃'.repeat(200);
    expect(() => encodeWorkout(input([block({ notes: emoji })]))).not.toThrow();
    expect(() => encodeWorkout(input([block({ notes: `${emoji}x` })]))).toThrow(
      /Step 1 notes .*200 characters/,
    );
    const long = '🏃'.repeat(512);
    expect(() => encodeWorkout(input([block()], { notes: long }))).not.toThrow();
    expect(() => encodeWorkout(input([block()], { notes: `${long}x` }))).toThrow(
      /Workout notes .*512 characters/,
    );
  });
});

describe('encodeWorkout validation (design D1 bounds)', () => {
  test.each<[string, WorkoutDuration, WorkoutDuration[]]>([
    [
      'time',
      { kind: 'time', seconds: 1 },
      [86_400, 0, 86_401, 1.5].map((s) => ({ kind: 'time', seconds: s })),
    ],
    [
      'distance',
      { kind: 'distance', metres: 1_000_000 },
      [1, 0, 1_000_001, 2.5].map((m) => ({ kind: 'distance', metres: m })),
    ],
    [
      'calories',
      { kind: 'calories', kcal: 9_999 },
      [1, 0, 10_000, 0.5].map((k) => ({ kind: 'calories', kcal: k })),
    ],
    [
      'heart rate above',
      { kind: 'heart_rate_above', bpm: 40 },
      [240, 39, 241, 120.5].map((bpm) => ({ kind: 'heart_rate_above', bpm })),
    ],
    [
      'heart rate below',
      { kind: 'heart_rate_below', bpm: 240 },
      [40, 39, 241, Number.NaN].map((bpm) => ({ kind: 'heart_rate_below', bpm })),
    ],
  ])('checks %s duration bounds', (_name, valid, [otherValid, ...invalid]) => {
    expect(() => encodeOne({ duration: valid })).not.toThrow();
    expect(() => encodeOne({ duration: otherValid as WorkoutDuration })).not.toThrow();
    for (const duration of invalid) {
      expect(() => encodeOne({ duration }), JSON.stringify(duration)).toThrow(/^Step 1 /);
    }
  });

  test.each<[string, WorkoutTarget[], WorkoutTarget[]]>([
    [
      'pace',
      [
        { kind: 'pace', fastSecondsPerKm: 60, slowSecondsPerKm: 60 },
        { kind: 'pace', fastSecondsPerKm: 3_600, slowSecondsPerKm: 3_600 },
      ],
      [
        { kind: 'pace', fastSecondsPerKm: 59, slowSecondsPerKm: 300 },
        { kind: 'pace', fastSecondsPerKm: 300, slowSecondsPerKm: 3_601 },
        { kind: 'pace', fastSecondsPerKm: 301, slowSecondsPerKm: 300 },
        { kind: 'pace', fastSecondsPerKm: 300.5, slowSecondsPerKm: 400 },
      ],
    ],
    [
      'cadence',
      [
        { kind: 'cadence', low: 1, high: 1 },
        { kind: 'cadence', low: 300, high: 300 },
      ],
      [
        { kind: 'cadence', low: 0, high: 90 },
        { kind: 'cadence', low: 90, high: 301 },
        { kind: 'cadence', low: 91, high: 90 },
        { kind: 'cadence', low: 85, high: 90.5 },
      ],
    ],
    [
      'heart rate zone',
      [
        { kind: 'heart_rate_zone', zone: 1 },
        { kind: 'heart_rate_zone', zone: 5 },
      ],
      [0, 6, 2.5].map((zone) => ({ kind: 'heart_rate_zone', zone })),
    ],
    [
      'custom heart rate',
      [
        { kind: 'heart_rate', lowBpm: 40, highBpm: 40 },
        { kind: 'heart_rate', lowBpm: 240, highBpm: 240 },
      ],
      [
        { kind: 'heart_rate', lowBpm: 39, highBpm: 150 },
        { kind: 'heart_rate', lowBpm: 150, highBpm: 241 },
        { kind: 'heart_rate', lowBpm: 151, highBpm: 150 },
        { kind: 'heart_rate', lowBpm: 140.5, highBpm: 150 },
      ],
    ],
  ])('checks %s target bounds', (_name, valid, invalid) => {
    for (const target of valid) {
      expect(() => encodeOne({ target }), JSON.stringify(target)).not.toThrow();
    }
    for (const target of invalid) {
      expect(() => encodeOne({ target }), JSON.stringify(target)).toThrow(/^Step 1 /);
    }
  });

  test('names the step inside a repeat that is out of range', () => {
    const bad = step({ duration: { kind: 'time', seconds: 0 } });
    const blocks: WorkoutBlock[] = [
      block(),
      { kind: 'repeat', repeatCount: 2, steps: [step(), bad] },
    ];
    expect(() => encodeWorkout(input(blocks))).toThrow(
      'Step 2.2 time must be a whole number from 1 to 86400 seconds.',
    );
  });

  test('checks repeat count and refuses an empty repeat', () => {
    const repeatOf = (repeatCount: number, steps = [step()]): WorkoutBlock[] => [
      { kind: 'repeat', repeatCount, steps },
    ];
    expect(() => encodeWorkout(input(repeatOf(1)))).not.toThrow();
    expect(() => encodeWorkout(input(repeatOf(99)))).not.toThrow();
    for (const count of [0, 100, 2.5]) {
      expect(() => encodeWorkout(input(repeatOf(count))), String(count)).toThrow(
        'Step 1 repeat count must be a whole number from 1 to 99.',
      );
    }
    expect(() => encodeWorkout(input(repeatOf(2, [])))).toThrow(
      'Step 1 repeat needs at least one step.',
    );
  });

  test('refuses bad workout name, empty workout, and more than 20 steps (spec "Too many steps")', () => {
    expect(() => encodeWorkout(input([], { name: '' }))).toThrow(/at least 1 character/);
    expect(() => encodeWorkout(input([], { name: 'Empty' }))).toThrow(/at least one workout step/);
    const twenty = Array.from({ length: MAX_WORKOUT_STEPS }, () => block());
    expect(countWorkoutSteps(twenty)).toBe(20);
    expect(() => encodeWorkout(input(twenty))).not.toThrow();
    const twentyOne: WorkoutBlock[] = [
      ...twenty.slice(1),
      { kind: 'repeat', repeatCount: 2, steps: [step()] },
    ];
    expect(countWorkoutSteps(twentyOne)).toBe(21);
    expect(() => encodeWorkout(input(twentyOne))).toThrow(/at most 20 steps/);
  });
});

describe('encodeWorkout FIT identity', () => {
  const blocks = [block()];

  test('preserves explicit identity (serialNumber, timeCreated) across round-trip decode', () => {
    const identity: WorkoutFitIdentity = { serialNumber: 0x1234_5678, timeCreated: 1_165_500_000 };
    const { fileId } = decode(encodeWorkout(input(blocks, { name: 'Easy Run' }), identity));
    expect(fileId).toMatchObject({
      type: 'workout',
      manufacturer: WORKOUT_MANUFACTURER,
      product: WORKOUT_PRODUCT,
      serialNumber: 0x1234_5678,
      timeCreated: 1_165_500_000,
    });
  });

  test('accepts boundary identity values and partial identity options', () => {
    const max = decode(encodeWorkout(input(blocks), { serialNumber: 0xffff_ffff, timeCreated: 0 }));
    expect(max.fileId).toMatchObject({ serialNumber: 0xffff_ffff, timeCreated: 0 });
    const partial = decode(encodeWorkout(input(blocks), { serialNumber: 42 }));
    expect(partial.fileId?.serialNumber).toBe(42);
    expect(typeof partial.fileId?.timeCreated).toBe('number');
    expect(() =>
      encodeWorkout(input(blocks), { serialNumber: 1, timeCreated: 0xffff_ffff }),
    ).not.toThrow();
  });

  test('rejects invalid identity values', () => {
    const value = input(blocks);
    for (const badSerial of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 0x1_0000_0000]) {
      expect(() => encodeWorkout(value, { serialNumber: badSerial })).toThrow(/serialNumber/);
    }
    for (const badTime of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 0x1_0000_0000]) {
      expect(() => encodeWorkout(value, { timeCreated: badTime })).toThrow(/timeCreated/);
    }
  });
});

import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, test } from 'vitest';

import {
  countWorkoutSteps,
  encodeWorkout,
  MAX_WORKOUT_STEPS,
  WORKOUT_MANUFACTURER,
  WORKOUT_PRODUCT,
  type WorkoutBlock,
  type WorkoutFitIdentity,
} from './workout';

describe('workout step count and encoder (task 5.2, spec "Send a workout")', () => {
  test('encodes warmup, 5x repeat block, cooldown and decodes exact steps and repeat count', () => {
    const blocks: WorkoutBlock[] = [
      {
        kind: 'step',
        label: 'Warm up',
        intensity: 'warmup',
        duration: { kind: 'time', seconds: 600 },
        target: { kind: 'open' },
      },
      {
        kind: 'repeat',
        repeatCount: 5,
        work: {
          duration: { kind: 'time', seconds: 180 },
          target: { kind: 'heart_rate', lowBpm: 160, highBpm: 175 },
        },
        rest: {
          duration: { kind: 'time', seconds: 120 },
          target: { kind: 'open' },
        },
      },
      {
        kind: 'step',
        label: 'Cool down',
        intensity: 'cooldown',
        duration: { kind: 'time', seconds: 600 },
        target: { kind: 'open' },
      },
    ];

    expect(countWorkoutSteps(blocks)).toBe(5);
    const bytes = encodeWorkout({ name: '5x3 Intervals', sport: 'running', blocks });

    const stream = Stream.fromByteArray(bytes);
    expect(Decoder.isFIT(stream)).toBe(true);
    const decoder = new Decoder(stream);
    expect(decoder.checkIntegrity()).toBe(true);

    const { messages, errors } = decoder.read() as {
      messages: {
        fileIdMesgs?: Array<{ type?: string }>;
        workoutMesgs?: Array<{ wktName?: string; sport?: string; numValidSteps?: number }>;
        workoutStepMesgs?: Array<{
          messageIndex?: number;
          intensity?: string;
          durationType?: string;
          durationValue?: number;
          targetType?: string;
          customTargetValueLow?: number;
          customTargetValueHigh?: number;
        }>;
      };
      errors: unknown[];
    };

    expect(errors).toEqual([]);
    expect(messages.fileIdMesgs?.[0]?.type).toBe('workout');
    expect(messages.workoutMesgs?.[0]).toMatchObject({
      wktName: '5x3 Intervals',
      sport: 'running',
      numValidSteps: 5,
    });
    const steps = messages.workoutStepMesgs ?? [];
    expect(steps).toHaveLength(5);
    expect(steps.map((s) => s.messageIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(steps[0]).toMatchObject({
      wktStepName: 'Warm up',
      intensity: 'warmup',
      durationType: 'time',
      durationValue: 600_000,
      targetType: 'open',
    });
    expect(steps[1]).toMatchObject({
      intensity: 'active',
      durationType: 'time',
      durationValue: 180_000,
      targetType: 'heartRate',
      customTargetValueLow: 260,
      customTargetValueHigh: 275,
    });
    expect(steps[2]).toMatchObject({
      intensity: 'rest',
      durationType: 'time',
      durationValue: 120_000,
    });
    expect(steps[3]).toMatchObject({
      durationType: 'repeatUntilStepsCmplt',
      durationValue: 1,
      targetType: 'open',
      targetValue: 5,
    });
    expect(steps[4]).toMatchObject({
      wktStepName: 'Cool down',
      intensity: 'cooldown',
      durationType: 'time',
      durationValue: 600_000,
    });
  });

  test('encodes distance steps, pace targets, and open durations', () => {
    const blocks: WorkoutBlock[] = [
      {
        kind: 'step',
        label: 'Fast 400m',
        intensity: 'active',
        duration: { kind: 'distance', metres: 400 },
        target: { kind: 'pace', fastSecondsPerKm: 240, slowSecondsPerKm: 300 },
      },
      {
        kind: 'step',
        label: '',
        intensity: 'rest',
        duration: { kind: 'open' },
        target: { kind: 'open' },
      },
    ];
    const bytes = encodeWorkout({ name: 'Track 400s', sport: 'running', blocks });
    const { messages, errors } = new Decoder(Stream.fromByteArray(bytes)).read() as {
      messages: {
        workoutStepMesgs?: Array<{
          messageIndex?: number;
          durationType?: string;
          durationValue?: number;
          targetType?: string;
          customTargetValueLow?: number;
          customTargetValueHigh?: number;
        }>;
      };
      errors: unknown[];
    };
    expect(errors).toEqual([]);
    const steps = messages.workoutStepMesgs ?? [];
    expect(steps[0]).toMatchObject({
      messageIndex: 0,
      durationType: 'distance',
      durationValue: 40_000,
      targetType: 'speed',
      customTargetValueLow: Math.round((1000 / 300) * 1000),
      customTargetValueHigh: Math.round((1000 / 240) * 1000),
    });
    expect(steps[1]).toMatchObject({
      messageIndex: 1,
      durationType: 'open',
      durationValue: 0,
      targetType: 'open',
    });
  });

  test('refuses bad workout name, empty workout, and more than 20 steps (spec "Too many steps")', () => {
    expect(() => encodeWorkout({ name: '', sport: 'running', blocks: [] })).toThrow(
      /at least 1 character/,
    );
    expect(() => encodeWorkout({ name: 'Empty', sport: 'running', blocks: [] })).toThrow(
      /at least one workout step/,
    );

    const twenty: WorkoutBlock[] = Array.from({ length: MAX_WORKOUT_STEPS }, (_, i) => ({
      kind: 'step',
      label: `Step ${String(i + 1)}`,
      intensity: 'active',
      duration: { kind: 'distance', metres: 400 },
      target: { kind: 'pace', fastSecondsPerKm: 240, slowSecondsPerKm: 270 },
    }));
    expect(countWorkoutSteps(twenty)).toBe(20);
    expect(() =>
      encodeWorkout({ name: 'Twenty Steps', sport: 'running', blocks: twenty }),
    ).not.toThrow();

    const twentyOne: WorkoutBlock[] = [
      ...twenty,
      {
        kind: 'step',
        label: 'Extra',
        intensity: 'active',
        duration: { kind: 'open' },
        target: { kind: 'open' },
      },
    ];
    expect(countWorkoutSteps(twentyOne)).toBe(21);
    expect(() => encodeWorkout({ name: 'Too Many', sport: 'running', blocks: twentyOne })).toThrow(
      /at most 20 steps/,
    );
  });

  test('preserves explicit FIT identity (serialNumber, timeCreated) across round-trip decode', () => {
    const blocks: WorkoutBlock[] = [
      {
        kind: 'step',
        label: 'Easy',
        intensity: 'active',
        duration: { kind: 'time', seconds: 1800 },
        target: { kind: 'open' },
      },
    ];
    const identity: WorkoutFitIdentity = {
      serialNumber: 0x1234_5678,
      timeCreated: 1_165_500_000,
    };

    const bytes = encodeWorkout({ name: 'Easy Run', sport: 'running', blocks }, identity);
    const stream = Stream.fromByteArray(bytes);
    expect(Decoder.isFIT(stream)).toBe(true);
    const decoder = new Decoder(stream);
    expect(decoder.checkIntegrity()).toBe(true);

    const { messages, errors } = decoder.read({ convertDateTimesToDates: false }) as {
      messages: {
        fileIdMesgs?: Array<{
          type?: string;
          manufacturer?: string;
          product?: number;
          serialNumber?: number;
          timeCreated?: number;
        }>;
      };
      errors: unknown[];
    };

    expect(errors).toEqual([]);
    expect(messages.fileIdMesgs?.[0]).toMatchObject({
      type: 'workout',
      manufacturer: WORKOUT_MANUFACTURER,
      product: WORKOUT_PRODUCT,
      serialNumber: 0x1234_5678,
      timeCreated: 1_165_500_000,
    });
  });

  test('accepts boundary valid identity values and partial identity options', () => {
    const blocks: WorkoutBlock[] = [
      {
        kind: 'step',
        label: 'Run',
        intensity: 'active',
        duration: { kind: 'open' },
        target: { kind: 'open' },
      },
    ];

    const maxSerialBytes = encodeWorkout(
      { name: 'Max Serial', sport: 'running', blocks },
      { serialNumber: 0xffff_ffff, timeCreated: 0 },
    );
    const maxSerialDecoded = new Decoder(Stream.fromByteArray(maxSerialBytes)).read({
      convertDateTimesToDates: false,
    }) as {
      messages: { fileIdMesgs?: Array<{ serialNumber?: number; timeCreated?: number }> };
      errors: unknown[];
    };
    expect(maxSerialDecoded.errors).toEqual([]);
    expect(maxSerialDecoded.messages.fileIdMesgs?.[0]).toMatchObject({
      serialNumber: 0xffff_ffff,
      timeCreated: 0,
    });

    const partialBytes = encodeWorkout(
      { name: 'Partial Id', sport: 'running', blocks },
      { serialNumber: 42 },
    );
    const partialDecoded = new Decoder(Stream.fromByteArray(partialBytes)).read({
      convertDateTimesToDates: false,
    }) as {
      messages: { fileIdMesgs?: Array<{ serialNumber?: number; timeCreated?: number }> };
      errors: unknown[];
    };
    expect(partialDecoded.errors).toEqual([]);
    expect(partialDecoded.messages.fileIdMesgs?.[0]?.serialNumber).toBe(42);
    expect(typeof partialDecoded.messages.fileIdMesgs?.[0]?.timeCreated).toBe('number');

    expect(() =>
      encodeWorkout(
        { name: 'Max Time', sport: 'running', blocks },
        { serialNumber: 1, timeCreated: 0xffff_ffff },
      ),
    ).not.toThrow();
  });

  test('rejects invalid FIT identity values', () => {
    const input = {
      name: 'Tempo',
      sport: 'running' as const,
      blocks: [
        {
          kind: 'step' as const,
          label: 'Tempo',
          intensity: 'active' as const,
          duration: { kind: 'time' as const, seconds: 1200 },
          target: { kind: 'open' as const },
        },
      ],
    };

    for (const badSerial of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 0x1_0000_0000]) {
      expect(() => encodeWorkout(input, { serialNumber: badSerial })).toThrow(/serialNumber/);
    }

    for (const badTime of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 0x1_0000_0000]) {
      expect(() => encodeWorkout(input, { timeCreated: badTime })).toThrow(/timeCreated/);
    }
  });
});

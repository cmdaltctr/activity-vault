import { Decoder, Stream } from '@garmin/fitsdk';
import { describe, expect, test } from 'vitest';

import { countWorkoutSteps, encodeWorkout, MAX_WORKOUT_STEPS, type WorkoutBlock } from './workout';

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
});

import { describe, expect, test } from 'vitest';

import type { WorkoutBlock, WorkoutStep } from './workout';
import { stepProblems } from './workout-form';
import {
  DURATION_CHOICES,
  distanceText,
  durationChoice,
  durationForChoice,
  durationSummary,
  estimateMetres,
  estimateSeconds,
  overviewBars,
  stepColour,
  stepSummary,
  TARGET_CHOICES,
  targetForChoice,
  targetText,
  UNKNOWN_STEP_SECONDS,
  workoutEstimate,
} from './workout-summary';

function step(overrides: Partial<WorkoutStep> = {}): WorkoutStep {
  return {
    stepType: 'active',
    notes: '',
    duration: { kind: 'open' },
    target: { kind: 'open' },
    ...overrides,
  };
}

const PACE_530_600 = { kind: 'pace', fastSecondsPerKm: 330, slowSecondsPerKm: 360 } as const;

describe('estimates per step', () => {
  test('a time step takes its own time; a distance step with a pace takes metres x mid-pace', () => {
    expect(estimateSeconds(step({ duration: { kind: 'time', seconds: 600 } }))).toBe(600);
    expect(
      estimateSeconds(step({ duration: { kind: 'distance', metres: 1000 }, target: PACE_530_600 })),
    ).toBe(345);
    expect(
      estimateSeconds(step({ duration: { kind: 'distance', metres: 400 }, target: PACE_530_600 })),
    ).toBe(138);
  });

  test('has no time estimate without a time or a distance and pace', () => {
    expect(estimateSeconds(step({ duration: { kind: 'distance', metres: 1000 } }))).toBeNull();
    expect(estimateSeconds(step({ target: PACE_530_600 }))).toBeNull();
    expect(estimateSeconds(step({ duration: { kind: 'calories', kcal: 100 } }))).toBeNull();
    expect(
      estimateSeconds(
        step({
          duration: { kind: 'distance', metres: 1000 },
          target: { kind: 'heart_rate', lowBpm: 140, highBpm: 160 },
        }),
      ),
    ).toBeNull();
  });

  test('a distance step takes its own distance; a time step with a pace takes seconds / mid-pace', () => {
    expect(estimateMetres(step({ duration: { kind: 'distance', metres: 400 } }))).toBe(400);
    expect(
      estimateMetres(step({ duration: { kind: 'time', seconds: 690 }, target: PACE_530_600 })),
    ).toBe(2000);
    expect(estimateMetres(step({ duration: { kind: 'time', seconds: 600 } }))).toBeNull();
    expect(
      estimateMetres(
        step({ duration: { kind: 'heart_rate_below', bpm: 120 }, target: PACE_530_600 }),
      ),
    ).toBeNull();
  });
});

describe('workoutEstimate', () => {
  test('multiplies repeat steps by the repeat count and adds only known values', () => {
    const blocks: WorkoutBlock[] = [
      { kind: 'step', ...step({ stepType: 'warmup', duration: { kind: 'time', seconds: 600 } }) },
      {
        kind: 'repeat',
        repeatCount: 5,
        steps: [
          step({ duration: { kind: 'distance', metres: 1000 }, target: PACE_530_600 }),
          step({ stepType: 'recovery', duration: { kind: 'time', seconds: 120 } }),
        ],
      },
      { kind: 'step', ...step({ stepType: 'cooldown' }) },
    ];
    expect(workoutEstimate(blocks)).toEqual({
      seconds: 600 + 5 * (345 + 120),
      metres: 5000,
      isTimePartial: true,
      isDistancePartial: true,
    });
  });

  test('is complete when every step is known, and null when none is', () => {
    const known: WorkoutBlock[] = [
      {
        kind: 'step',
        ...step({ duration: { kind: 'distance', metres: 1000 }, target: PACE_530_600 }),
      },
    ];
    expect(workoutEstimate(known)).toEqual({
      seconds: 345,
      metres: 1000,
      isTimePartial: false,
      isDistancePartial: false,
    });
    expect(workoutEstimate([{ kind: 'step', ...step() }])).toEqual({
      seconds: null,
      metres: null,
      isTimePartial: true,
      isDistancePartial: true,
    });
    expect(workoutEstimate([])).toEqual({
      seconds: null,
      metres: null,
      isTimePartial: false,
      isDistancePartial: false,
    });
  });
});

describe('text', () => {
  test('distance in km with two decimals from 1 km, else whole metres', () => {
    expect(distanceText(1000)).toBe('1.00 km');
    expect(distanceText(12_345)).toBe('12.35 km');
    expect(distanceText(999)).toBe('999 m');
    expect(distanceText(400)).toBe('400 m');
  });

  test('duration value and label for every kind', () => {
    expect(durationSummary({ kind: 'time', seconds: 600 })).toEqual({
      value: '10:00',
      label: 'Total Time',
    });
    expect(durationSummary({ kind: 'time', seconds: 3723 })).toEqual({
      value: '1:02:03',
      label: 'Total Time',
    });
    expect(durationSummary({ kind: 'distance', metres: 1000 })).toEqual({
      value: '1.00 km',
      label: 'Total Distance',
    });
    expect(durationSummary({ kind: 'open' })).toEqual({
      value: 'Lap Button Press',
      label: 'Duration',
    });
    expect(durationSummary({ kind: 'calories', kcal: 1200 })).toEqual({
      value: '1,200 kcal',
      label: 'Calories',
    });
    expect(durationSummary({ kind: 'heart_rate_above', bpm: 150 })).toEqual({
      value: 'Above 150 bpm',
      label: 'Heart Rate',
    });
    expect(durationSummary({ kind: 'heart_rate_below', bpm: 120 })).toEqual({
      value: 'Below 120 bpm',
      label: 'Heart Rate',
    });
  });

  test('target text for every kind', () => {
    expect(targetText(PACE_530_600, 'running')).toBe('5:45 /km (5:30-6:00 /km)');
    expect(targetText({ kind: 'cadence', low: 150, high: 170 }, 'running')).toBe('150-170 spm');
    expect(targetText({ kind: 'cadence', low: 150, high: 170 }, 'walking')).toBe('150-170 spm');
    expect(targetText({ kind: 'cadence', low: 150, high: 170 }, 'hiking')).toBe('150-170 spm');
    expect(targetText({ kind: 'cadence', low: 80, high: 90 }, 'cycling')).toBe('80-90 rpm');
    expect(targetText({ kind: 'cadence', low: 80, high: 90 }, 'generic')).toBe('80-90 rpm');
    expect(targetText({ kind: 'heart_rate_zone', zone: 1 }, 'running')).toBe('Zone 1 (Warm Up)');
    expect(targetText({ kind: 'heart_rate_zone', zone: 2 }, 'running')).toBe('Zone 2 (Easy)');
    expect(targetText({ kind: 'heart_rate_zone', zone: 3 }, 'running')).toBe('Zone 3 (Aerobic)');
    expect(targetText({ kind: 'heart_rate_zone', zone: 4 }, 'running')).toBe('Zone 4 (Threshold)');
    expect(targetText({ kind: 'heart_rate_zone', zone: 5 }, 'running')).toBe('Zone 5 (Maximum)');
    expect(targetText({ kind: 'heart_rate_zone', zone: 9 }, 'running')).toBe('Zone 9');
    expect(targetText({ kind: 'heart_rate', lowBpm: 140, highBpm: 160 }, 'running')).toBe(
      '140-160 bpm',
    );
    expect(targetText({ kind: 'open' }, 'running')).toBeNull();
  });
});

describe('stepSummary', () => {
  test('spec example: 1 km at 5:30-6:00 /km shows distance, est time 5:45 and the target', () => {
    const summary = stepSummary(
      step({ duration: { kind: 'distance', metres: 1000 }, target: PACE_530_600 }),
      'running',
    );
    expect(summary).toEqual([
      { value: '1.00 km', label: 'Total Distance' },
      { value: '5:45', label: 'Est Time' },
      { value: '5:45 /km (5:30-6:00 /km)', label: 'Intensity Target' },
    ]);
  });

  test('a lap button step shows only its duration', () => {
    expect(stepSummary(step(), 'running')).toEqual([
      { value: 'Lap Button Press', label: 'Duration' },
    ]);
  });

  test('a time step with a pace shows its estimated distance', () => {
    expect(
      stepSummary(
        step({ duration: { kind: 'time', seconds: 690 }, target: PACE_530_600 }),
        'running',
      ),
    ).toEqual([
      { value: '11:30', label: 'Total Time' },
      { value: '2.00 km', label: 'Est Distance' },
      { value: '5:45 /km (5:30-6:00 /km)', label: 'Intensity Target' },
    ]);
  });

  test('a time step with no pace shows no estimate', () => {
    expect(
      stepSummary(
        step({
          duration: { kind: 'time', seconds: 60 },
          target: { kind: 'heart_rate_zone', zone: 2 },
        }),
        'running',
      ),
    ).toEqual([
      { value: '1:00', label: 'Total Time' },
      { value: 'Zone 2 (Easy)', label: 'Intensity Target' },
    ]);
  });
});

describe('overview', () => {
  test('colours and heights by step type', () => {
    expect(stepColour('warmup')).toBe('red');
    expect(stepColour('active')).toBe('blue');
    expect(stepColour('recovery')).toBe('cyan');
    expect(stepColour('rest')).toBe('neutral');
    expect(stepColour('cooldown')).toBe('green');
    expect(stepColour('other')).toBe('purple');
  });

  test('one bar per step in order, repeats expanded, unknown time weighted as 5 minutes', () => {
    const blocks: WorkoutBlock[] = [
      { kind: 'step', ...step({ stepType: 'warmup', duration: { kind: 'time', seconds: 600 } }) },
      {
        kind: 'repeat',
        repeatCount: 2,
        steps: [
          step({ duration: { kind: 'distance', metres: 1000 }, target: PACE_530_600 }),
          step({ stepType: 'recovery', duration: { kind: 'time', seconds: 120 } }),
        ],
      },
      { kind: 'step', ...step({ stepType: 'rest' }) },
      { kind: 'step', ...step({ stepType: 'other', duration: { kind: 'time', seconds: 30 } }) },
      { kind: 'step', ...step({ stepType: 'cooldown' }) },
    ];
    const bars = overviewBars(blocks, 'running');
    expect(bars.map((bar) => [bar.stepType, bar.weight, bar.height, bar.colour])).toEqual([
      ['warmup', 600, 'medium', 'red'],
      ['active', 345, 'tall', 'blue'],
      ['recovery', 120, 'short', 'cyan'],
      ['active', 345, 'tall', 'blue'],
      ['recovery', 120, 'short', 'cyan'],
      ['rest', UNKNOWN_STEP_SECONDS, 'short', 'neutral'],
      ['other', 30, 'tall', 'purple'],
      ['cooldown', 300, 'medium', 'green'],
    ]);
    expect(bars[0]?.label).toBe('Warm up, 10:00');
    expect(bars[1]?.label).toBe('Run, 1.00 km');
    expect(bars[5]?.label).toBe('Rest, Lap Button Press');
    expect(UNKNOWN_STEP_SECONDS).toBe(300);
  });
});

describe('duration and target choices', () => {
  test('maps both heart-rate durations to one choice', () => {
    expect(durationChoice({ kind: 'heart_rate_above', bpm: 150 })).toBe('heart_rate');
    expect(durationChoice({ kind: 'heart_rate_below', bpm: 120 })).toBe('heart_rate');
    expect(durationChoice({ kind: 'time', seconds: 60 })).toBe('time');
    expect(durationChoice({ kind: 'open' })).toBe('open');
  });

  test('every choice starts with a valid value of its own kind', () => {
    expect(DURATION_CHOICES.map((choice) => choice.label)).toEqual([
      'Time',
      'Distance',
      'Lap Button Press',
      'Calories',
      'Heart Rate',
    ]);
    for (const { value } of DURATION_CHOICES) {
      const duration = durationForChoice(value);
      expect(durationChoice(duration)).toBe(value);
      expect(stepProblems(step({ duration })).duration).toBeNull();
    }
    expect(durationForChoice('heart_rate')).toEqual({ kind: 'heart_rate_above', bpm: 140 });
    expect(TARGET_CHOICES.map((choice) => choice.label)).toEqual([
      'No Target',
      'Pace',
      'Cadence',
      'Heart Rate Zone',
      'Custom Heart Rate',
    ]);
    for (const { value } of TARGET_CHOICES) {
      const target = targetForChoice(value, 'running');
      expect(target.kind).toBe(value);
      expect(stepProblems(step({ target })).target).toBeNull();
    }
  });

  test('cadence starts in spm on foot and rpm otherwise', () => {
    expect(targetForChoice('cadence', 'walking')).toEqual({ kind: 'cadence', low: 160, high: 180 });
    expect(targetForChoice('cadence', 'cycling')).toEqual({ kind: 'cadence', low: 80, high: 90 });
  });
});

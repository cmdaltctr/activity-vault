import { describe, expect, test } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { HrZones } from '../../../ipc/bindings/HrZones';
import { DASH } from '../../../shared/lib/units';
import {
  buildStatsColumns,
  defaultSpeedUnit,
  formatCadence,
  formatDetailedDistance,
  formatHeartRateByUnit,
  formatPower,
  formatSpeedMetric,
  formatSteps,
  formatTrainingEffect,
  resolveMaxHeartRate,
} from './stats';
import { WALK } from './test-detail';

const SAMPLE_ZONES: HrZones = {
  source: 'fit',
  maxHeartRate: 180,
  zones: [
    { zone: 1, minBpm: 90, maxBpm: 108, seconds: 600 },
    { zone: 2, minBpm: 109, maxBpm: 126, seconds: 900 },
    { zone: 3, minBpm: 127, maxBpm: 144, seconds: 300 },
    { zone: 4, minBpm: 145, maxBpm: 162, seconds: 120 },
    { zone: 5, minBpm: 163, maxBpm: null, seconds: 60 },
  ],
};

describe('formatTrainingEffect', () => {
  test('maps every Garmin scale threshold cleanly', () => {
    expect(formatTrainingEffect(null)).toBe(DASH);
    expect(formatTrainingEffect(0.2)).toBe('0.2 No Benefit');
    expect(formatTrainingEffect(1.0)).toBe('1.0 Minor');
    expect(formatTrainingEffect(1.9)).toBe('1.9 Minor');
    expect(formatTrainingEffect(2.5)).toBe('2.5 Maintaining');
    expect(formatTrainingEffect(3.4)).toBe('3.4 Improving');
    expect(formatTrainingEffect(4.6)).toBe('4.6 Highly Improving');
    expect(formatTrainingEffect(5.0)).toBe('5.0 Overreaching');
  });
});

describe('formatHeartRateByUnit & resolveMaxHeartRate', () => {
  test('uses hrZones.maxHeartRate when present, else max(maxHeartRate, 190)', () => {
    expect(resolveMaxHeartRate({ hrZones: SAMPLE_ZONES, maxHeartRate: 170 })).toBe(180);
    expect(resolveMaxHeartRate({ hrZones: null, maxHeartRate: 170 })).toBe(190);
    expect(resolveMaxHeartRate({ hrZones: null, maxHeartRate: 202 })).toBe(202);
    expect(resolveMaxHeartRate({ hrZones: null, maxHeartRate: null })).toBe(190);
  });

  test('formats bpm, % of max, and HR zones from hrZones boundaries', () => {
    const withZones = { hrZones: SAMPLE_ZONES, maxHeartRate: 170 };
    expect(formatHeartRateByUnit(null, 'bpm', withZones)).toBe(DASH);
    expect(formatHeartRateByUnit(0, 'pct', withZones)).toBe(DASH);
    expect(formatHeartRateByUnit(74, 'bpm', withZones)).toBe('74 bpm');
    expect(formatHeartRateByUnit(74, 'pct', withZones)).toBe('41%');
    expect(formatHeartRateByUnit(107, 'pct', withZones)).toBe('59%');
    expect(formatHeartRateByUnit(74, 'zone', withZones)).toBe('< Z1');
    expect(formatHeartRateByUnit(95, 'zone', withZones)).toBe('Z1');
    expect(formatHeartRateByUnit(115, 'zone', withZones)).toBe('Z2');
    expect(formatHeartRateByUnit(140, 'zone', withZones)).toBe('Z3');
    expect(formatHeartRateByUnit(150, 'zone', withZones)).toBe('Z4');
    expect(formatHeartRateByUnit(170, 'zone', withZones)).toBe('Z5');
  });

  test('falls back to percentage-based zones when hrZones is null', () => {
    const noZones = { hrZones: null, maxHeartRate: 160 }; // max defaults to 190
    expect(formatHeartRateByUnit(100, 'zone', noZones)).toBe('Z1'); // >= 95
    expect(formatHeartRateByUnit(120, 'zone', noZones)).toBe('Z2'); // >= 114
    expect(formatHeartRateByUnit(140, 'zone', noZones)).toBe('Z3'); // >= 133
    expect(formatHeartRateByUnit(160, 'zone', noZones)).toBe('Z4'); // >= 152
    expect(formatHeartRateByUnit(175, 'zone', noZones)).toBe('Z5'); // >= 171
  });
});

describe('sport-specific unit defaults and formatters', () => {
  test('defaults to pace for walking, running, hiking and swimming, speed for cycling/other', () => {
    expect(defaultSpeedUnit('walking')).toBe('pace');
    expect(defaultSpeedUnit('running')).toBe('pace');
    expect(defaultSpeedUnit('hiking')).toBe('pace');
    expect(defaultSpeedUnit('lap_swimming')).toBe('pace');
    expect(defaultSpeedUnit('swimming')).toBe('pace');
    expect(defaultSpeedUnit('cycling')).toBe('speed');
    expect(defaultSpeedUnit('generic')).toBe('speed');
  });

  test('formats detailed distance, speed/pace, cadence, steps and power', () => {
    expect(formatDetailedDistance('running', 15660)).toBe('15.66 km');
    expect(formatDetailedDistance('lap_swimming', 750)).toBe('750 m');
    expect(formatDetailedDistance('yoga', 0)).toBe(DASH);
    expect(formatDetailedDistance('running', null)).toBe(DASH);

    expect(formatSpeedMetric(5000 / 3000, 'pace', 'walking')).toBe('10:00 min/km');
    expect(formatSpeedMetric(100 / 125, 'pace', 'lap_swimming')).toBe('2:05 min/100 m');
    expect(formatSpeedMetric(25 / 3.6, 'speed', 'cycling')).toBe('25.0 km/h');

    expect(formatCadence(89, 'walking')).toBe('89 spm');
    expect(formatCadence(85, 'cycling')).toBe('85 rpm');
    // Every running and walking key the normaliser doubles shows steps/min.
    for (const key of ['track', 'ultra', 'obstacle', 'indoor_running', 'indoor_walking']) {
      expect(formatCadence(170, key)).toBe('170 spm');
    }
    expect(formatCadence(null, 'running')).toBe(DASH);

    expect(formatSteps(22092)).toBe('22,092');
    expect(formatSteps(null)).toBe(DASH);

    expect(formatPower(215)).toBe('215 W');
    expect(formatPower(null)).toBe(DASH);
  });
});

describe('buildStatsColumns', () => {
  test('builds all 4 columns with rich activity detail fields', () => {
    const rich: ActivityDetail = {
      ...WALK,
      distance: 15660,
      calories: 421,
      aerobicTrainingEffect: 0.2,
      anaerobicTrainingEffect: 1.4,
      avgHeartRate: 74,
      maxHeartRate: 107,
      hrZones: SAMPLE_ZONES,
      timerTime: 3120,
      movingTime: 3000,
      elapsedTime: 3300,
      ascent: 1042,
      descent: 1103,
      minAltitude: 795,
      maxAltitude: 987,
      avgSpeed: 15660 / 3120,
      maxSpeed: 6.0,
      avgCadence: 89,
      maxCadence: 112,
      steps: 22092,
      avgPower: 210,
      maxPower: 340,
    };

    const cols = buildStatsColumns(rich, 'bpm', 'pace');
    expect(cols.overview).toEqual([
      { label: 'Distance', value: '15.66 km' },
      { label: 'Calories', value: '421 kcal' },
    ]);
    expect(cols.trainingEffect).toEqual([
      { label: 'Aerobic', value: '0.2 No Benefit' },
      { label: 'Anaerobic', value: '1.4 Minor' },
    ]);
    expect(cols.heartRate).toEqual([
      { label: 'Avg HR', value: '74 bpm' },
      { label: 'Max HR', value: '107 bpm' },
    ]);
    expect(cols.timing).toEqual([
      { label: 'Time', value: '52:00' },
      { label: 'Moving Time', value: '50:00' },
      { label: 'Elapsed Time', value: '55:00' },
    ]);
    expect(cols.elevation).toEqual([
      { label: 'Ascent', value: '1,042 m' },
      { label: 'Total Descent', value: '1,103 m' },
      { label: 'Min Elev', value: '795 m' },
      { label: 'Max Elev', value: '987 m' },
    ]);
    expect(cols.pool).toBeNull();
    expect(cols.paceSpeed.map((i) => i.label)).toEqual([
      'Avg Pace',
      'Avg Moving Pace',
      'Best Pace',
    ]);
    expect(cols.cadence).toEqual([
      { label: 'Avg Cadence', value: '89 spm' },
      { label: 'Max Cadence', value: '112 spm' },
      { label: 'Steps', value: '22,092' },
    ]);
    expect(cols.power).toEqual([
      { label: 'Avg Power', value: '210 W' },
      { label: 'Max Power', value: '340 W' },
    ]);
  });

  test('switches paceSpeed labels to Speed when speedUnit is speed and includes pool info for swims', () => {
    const swim: ActivityDetail = {
      ...WALK,
      sport: 'lap_swimming',
      distance: 750,
      poolLength: 25,
      numLengths: 30,
      avgPower: null,
      maxPower: null,
    };
    const cols = buildStatsColumns(swim, 'pct', 'speed');
    expect(cols.pool).toEqual([
      { label: 'Pool', value: '25 m' },
      { label: 'Lengths', value: '30' },
    ]);
    expect(cols.power).toBeNull();
    expect(cols.paceSpeed.map((i) => i.label)).toEqual([
      'Avg Speed',
      'Avg Moving Speed',
      'Max Speed',
    ]);
  });
});

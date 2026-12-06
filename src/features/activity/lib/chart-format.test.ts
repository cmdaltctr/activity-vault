import { describe, expect, test } from 'vitest';

import { DASH } from '../../../shared/lib/units';
import { formatAxisValue, formatChartValue } from './chart-format';

describe('formatAxisValue', () => {
  test('distance ticks are kilometres with one decimal, 0 included (spec "Hover" at 5.0 km)', () => {
    expect(formatAxisValue('distance', 5)).toBe('5.0 km');
    expect(formatAxisValue('distance', 0)).toBe('0.0 km');
  });

  test('time ticks are elapsed m:ss, or h:mm:ss from one hour', () => {
    expect(formatAxisValue('time', 125)).toBe('2:05');
    expect(formatAxisValue('time', 3725)).toBe('1:02:05');
  });
});

describe('formatChartValue', () => {
  test('shows each chart value at the cursor in its unit', () => {
    expect(formatChartValue('heartRate', 142)).toBe('142 bpm');
    expect(formatChartValue('elevation', 0)).toBe('0 m');
    expect(formatChartValue('speed', 36)).toBe('36.0 km/h');
    expect(formatChartValue('pace', 330)).toBe('5:30 min/km');
  });

  test('a gap shows the dash, not zero', () => {
    for (const kind of ['heartRate', 'elevation', 'speed', 'pace'] as const) {
      expect(formatChartValue(kind, null)).toBe(DASH);
    }
  });
});

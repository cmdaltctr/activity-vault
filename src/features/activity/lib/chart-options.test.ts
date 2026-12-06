import type uPlot from 'uplot';
import { describe, expect, test } from 'vitest';

import { chartOptions } from './chart-options';

const chart = Object.create(null) as uPlot;

function seriesValue(
  options: uPlot.Options,
  seriesIdx: number,
  raw: number | null,
  idx: number | null,
): string | number {
  const fn = options.series[seriesIdx]?.value;
  if (typeof fn !== 'function') throw new Error('series value must be a function');
  return fn(chart, raw as number, seriesIdx, idx);
}

describe('chartOptions', () => {
  test('the charts share the x cursor only, so no y line shows on the other charts', () => {
    const options = chartOptions({
      kind: 'heartRate',
      axis: 'distance',
      colours: { line: 'red', axis: 'grey', grid: 'grey' },
      syncKey: 'activity-1',
      width: 600,
      height: 200,
      xTotal: 8.42,
      yAverage: 132,
      onCursor: () => undefined,
    });
    // `null` for y: uPlot then syncs no y scale between the charts.
    expect(options.cursor?.sync).toEqual({ key: 'activity-1', scales: ['x', null] });
    // No drag zoom, so every chart keeps the same x range.
    expect(options.cursor?.drag).toEqual({ x: false, y: false, setScale: false });
  });

  test('idle legend shows total x and average y, while hover shows cursor sample', () => {
    const hr = chartOptions({
      kind: 'heartRate',
      axis: 'distance',
      colours: { line: 'red', axis: 'grey', grid: 'grey' },
      syncKey: 'activity-1',
      width: 600,
      height: 200,
      xTotal: 8.42,
      yAverage: 132,
      onCursor: () => undefined,
    });
    expect(seriesValue(hr, 0, null, null)).toBe('8.4 km');
    expect(seriesValue(hr, 1, null, null)).toBe('Avg 132 bpm');
    expect(seriesValue(hr, 0, 2.5, 4)).toBe('2.5 km');
    expect(seriesValue(hr, 1, 145, 4)).toBe('145 bpm');
    expect(seriesValue(hr, 1, null, 4)).toBe('–');

    const pace = chartOptions({
      kind: 'pace',
      axis: 'time',
      colours: { line: 'blue', axis: 'grey', grid: 'grey' },
      syncKey: 'activity-1',
      width: 600,
      height: 200,
      xTotal: 3661,
      yAverage: 330,
      onCursor: () => undefined,
    });
    expect(seriesValue(pace, 0, null, null)).toBe('1:01:01');
    expect(seriesValue(pace, 1, null, null)).toBe('Avg 5:30 min/km');

    const missing = chartOptions({
      kind: 'elevation',
      axis: 'distance',
      colours: { line: 'teal', axis: 'grey', grid: 'grey' },
      syncKey: 'activity-1',
      width: 600,
      height: 200,
      xTotal: null,
      yAverage: null,
      onCursor: () => undefined,
    });
    expect(seriesValue(missing, 0, null, null)).toBe('–');
    expect(seriesValue(missing, 1, null, null)).toBe('–');
  });
});

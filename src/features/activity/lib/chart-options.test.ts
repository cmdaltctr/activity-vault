import { expect, test } from 'vitest';

import { chartOptions } from './chart-options';

test('the charts share the x cursor only, so no y line shows on the other charts', () => {
  const options = chartOptions({
    kind: 'heartRate',
    axis: 'distance',
    colours: { line: 'red', axis: 'grey', grid: 'grey' },
    syncKey: 'activity-1',
    width: 600,
    height: 200,
    onCursor: () => undefined,
  });
  // `null` for y: uPlot then syncs no y scale between the charts.
  expect(options.cursor?.sync).toEqual({ key: 'activity-1', scales: ['x', null] });
  // No drag zoom, so every chart keeps the same x range.
  expect(options.cursor?.drag).toEqual({ x: false, y: false, setScale: false });
});

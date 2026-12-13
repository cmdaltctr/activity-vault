import type uPlot from 'uplot';
import { describe, expect, test } from 'vitest';

import type { SportMonthlyDistance } from '../../../ipc/bindings/SportMonthlyDistance';
import {
  chartData,
  chartOptions,
  monthsToAverage,
  stackMonthly,
  yAxisTicks,
  type ChartColours,
} from './chart';

const zeros = (): number[] => Array.from({ length: 12 }, () => 0);

function monthly(sport: string, values: Partial<Record<number, number>>): SportMonthlyDistance {
  const distance = zeros();
  for (const [month, metres] of Object.entries(values)) distance[Number(month) - 1] = metres ?? 0;
  return { sport, distance };
}

// Synthetic year: cycling and walking in March, walking alone in July, yoga with no distance.
const ROWS: SportMonthlyDistance[] = [
  monthly('cycling', { 3: 40_000, 12: 10_000 }),
  monthly('walking', { 3: 5_000, 7: 2_500 }),
  monthly('yoga', {}),
];

describe('stackMonthly (spec activity-totals, "Monthly chart")', () => {
  test('keeps only sports with some distance in the year, in the given order', () => {
    expect(stackMonthly(ROWS).sports).toEqual(['cycling', 'walking']);
  });

  test('keeps the metres of each sport unchanged, 12 per sport', () => {
    const { metres } = stackMonthly(ROWS);
    expect(metres).toEqual([ROWS[0]?.distance, ROWS[1]?.distance]);
  });

  test('stacks kilometres: each sport adds to the sports below it', () => {
    const { stackedKm } = stackMonthly(ROWS);
    expect(stackedKm[0]?.[2]).toBe(40);
    expect(stackedKm[1]?.[2]).toBe(45);
    expect(stackedKm[0]?.[6]).toBe(0);
    expect(stackedKm[1]?.[6]).toBe(2.5);
    expect(stackedKm[1]?.[11]).toBe(10);
  });

  test('the top of each bar is the month total of all sports', () => {
    const { stackedKm, metres } = stackMonthly(ROWS);
    const top = stackedKm.at(-1) ?? [];
    for (let month = 0; month < 12; month++) {
      const total = metres.reduce((sum, sport) => sum + (sport[month] ?? 0), 0);
      expect(top[month]).toBeCloseTo(total / 1000, 9);
    }
  });

  test('a year with no distance has no series', () => {
    expect(stackMonthly([monthly('yoga', {})])).toEqual({ sports: [], metres: [], stackedKm: [] });
    expect(stackMonthly([])).toEqual({ sports: [], metres: [], stackedKm: [] });
  });
});

describe('chartData', () => {
  test('x is the months 1 to 12, then one stacked series per sport', () => {
    const stack = stackMonthly(ROWS);
    const data = chartData(stack);
    expect(data[0]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(data.slice(1)).toEqual(stack.stackedKm);
  });
});

describe('chartOptions', () => {
  const colours: ChartColours = {
    sports: ['rgb(1, 113, 227)', 'rgb(11, 153, 31)'],
    axis: 'rgb(90, 90, 90)',
    grid: 'rgb(220, 220, 220)',
  };
  const bars = (() => null) as unknown as uPlot.Series.PathBuilder;
  const options = chartOptions(stackMonthly(ROWS), colours, { width: 600, height: 240 }, bars, 12);
  // The value callbacks ignore the chart, so a bare object stands in for it.
  const chart = Object.create(null) as uPlot;

  const value = (seriesIdx: number, idx: number | null): string | number => {
    const fn = options.series[seriesIdx]?.value;
    if (typeof fn !== 'function') throw new Error('series value must be a function');
    return fn(chart, 0, seriesIdx, idx);
  };

  test('one series per sport after x, named and coloured from the one sport map', () => {
    expect(options.series).toHaveLength(3);
    expect(options.series[1]).toMatchObject({
      label: 'Cycling',
      fill: colours.sports[0],
      stroke: colours.sports[0],
      paths: bars,
    });
    expect(options.series[2]).toMatchObject({
      label: 'Walking',
      fill: colours.sports[1],
      stroke: colours.sports[1],
      paths: bars,
    });
  });

  test('hover shows each sport its own distance for the month, not the stacked height', () => {
    expect(value(1, 2)).toBe('40.0 km');
    expect(value(2, 2)).toBe('5.0 km');
    expect(value(2, 6)).toBe('2.5 km');
  });

  test('hover on a month without distance for a sport shows a dash', () => {
    expect(value(1, 6)).toBe('–');
  });

  test('with no month under the cursor the values show monthly average per sport', () => {
    expect(value(1, null)).toBe('4.2 km');
    expect(value(2, null)).toBe('0.6 km');
  });

  test('the idle average divides by the months it is given, not always 12', () => {
    // 300 km in the first three months of the current year, shown in March: 100 km a month.
    const rows = [monthly('running', { 1: 100_000, 2: 120_000, 3: 80_000 })];
    const march = chartOptions(stackMonthly(rows), colours, { width: 1, height: 1 }, bars, 3);
    const fn = march.series[1]?.value;
    if (typeof fn !== 'function') throw new Error('series value must be a function');
    expect(fn(chart, 0, 1, null)).toBe('100.0 km');
    // Hover on a month still shows that month alone.
    expect(fn(chart, 0, 1, 1)).toBe('120.0 km');
  });

  test('the x value is the short month name on hover, and Avg / month when idle', () => {
    expect(value(0, 2)).toBe('Mar');
    expect(value(0, null)).toBe('Avg / month');
  });

  test('each sport bar starts on top of the sport below it (bands)', () => {
    expect(options.bands).toEqual([{ series: [2, 1] }]);
  });

  test('a single sport needs no band', () => {
    const one = chartOptions(
      stackMonthly([ROWS[0] as SportMonthlyDistance]),
      colours,
      {
        width: 600,
        height: 240,
      },
      bars,
      12,
    );
    expect(one.bands).toEqual([]);
  });

  test('three sports give two bands, each upper sport on the one below', () => {
    const three = stackMonthly([...ROWS.slice(0, 2), monthly('running', { 1: 1000 })]);
    const opts = chartOptions(
      three,
      { ...colours, sports: ['a', 'b', 'c'] },
      {
        width: 1,
        height: 1,
      },
      bars,
      12,
    );
    expect(opts.bands).toEqual([{ series: [2, 1] }, { series: [3, 2] }]);
  });

  test('the y scale starts at 0 and rounds up to a clean tick above the tallest stacked bar', () => {
    const range = options.scales?.y?.range;
    if (typeof range !== 'function') throw new Error('y range must be a function');
    expect(range(chart, 3, 45, 'y')).toEqual([0, 50]);
    expect(range(chart, 0, 125.1, 'y')).toEqual([0, 150]);
    const ticks = yAxisTicks(125.1);
    expect(ticks.splits).toEqual([0, 25, 50, 75, 100, 125, 150]);
    expect(ticks.splits.at(-1)).toBe(ticks.top);
  });

  test('an empty month range still has a visible y scale', () => {
    const range = options.scales?.y?.range;
    if (typeof range !== 'function') throw new Error('y range must be a function');
    expect(range(chart, 0, 0, 'y')).toEqual([0, 1]);
  });

  test('the x scale leaves half a month either side so the end bars are whole', () => {
    expect(options.scales?.x).toMatchObject({ time: false, range: [0.5, 12.5] });
  });

  test('the x axis has a tick per month named by its short name, the y axis is in km', () => {
    const [x, y] = options.axes ?? [];
    const splits = x?.splits;
    const xValues = x?.values;
    const yValues = y?.values;
    if (typeof splits !== 'function' || typeof xValues !== 'function') throw new Error('x axis');
    if (typeof yValues !== 'function') throw new Error('y axis');
    expect(splits(chart, 0, 0.5, 12.5, 1, 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(xValues(chart, [1, 9, 12], 0, 1, 1)).toEqual(['Jan', 'Sep', 'Dec']);
    expect(yValues(chart, [0, 20, 40], 1, 20, 20)).toEqual(['0 km', '20 km', '40 km']);
  });

  test('hover only: no drag zoom, no hover dots, and legend clicks cannot hide a sport', () => {
    const cursor = options.cursor;
    expect(cursor?.drag).toEqual({ x: false, y: false });
    expect(cursor?.points?.show).toBe(false);
    expect(options.series[1]?.points?.show).toBe(false);
    const click = cursor?.bind?.click;
    if (click === undefined) throw new Error('legend click must be bound');
    expect(click(chart, document.createElement('th'), () => null)).toBeNull();
  });

  test('axes use the token colours, so they follow light and dark', () => {
    expect(options.axes).toHaveLength(2);
    for (const axis of options.axes ?? []) {
      expect(axis.stroke).toBe(colours.axis);
      expect(axis.grid?.stroke).toBe(colours.grid);
    }
  });

  test('size is the given width and height', () => {
    expect(options.width).toBe(600);
    expect(options.height).toBe(240);
  });
});

describe('monthsToAverage (the idle "Avg / month" divisor)', () => {
  test('the current year counts the months up to and including the current month', () => {
    expect(monthsToAverage(2026, { year: 2026, month: 3 })).toBe(3);
    expect(monthsToAverage(2026, { year: 2026, month: 1 })).toBe(1);
    expect(monthsToAverage(2026, { year: 2026, month: 12 })).toBe(12);
  });

  test('a past year counts all 12 months', () => {
    expect(monthsToAverage(2025, { year: 2026, month: 3 })).toBe(12);
    expect(monthsToAverage(2019, { year: 2026, month: 1 })).toBe(12);
  });
});

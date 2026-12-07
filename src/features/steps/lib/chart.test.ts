import type uPlot from 'uplot';
import { describe, expect, test, vi } from 'vitest';

import type { StepsBucket } from '../../../ipc/bindings/StepsBucket';
import type { StepsSummary } from '../../../ipc/bindings/StepsSummary';
import {
  chartData,
  chartOptions,
  chartSubtitle,
  formatBucketHover,
  formatStepsCount,
  formatStepsDistance,
  summaryMetrics,
  xAxisLabel,
  xAxisSplits,
  yAxisTicks,
  type StepsChartColours,
} from './chart';
import { addDays } from './range';

function makeBucket(
  label: string,
  date: string,
  steps: number,
  distanceM: number,
  hourOfDay: number | null = null,
): StepsBucket {
  return { label, date, hourOfDay, steps, distanceM };
}

describe('formatting helpers and KPI summary metrics', () => {
  test('formats integers with thousand separators and distances to two decimals', () => {
    expect(formatStepsCount(0)).toBe('0');
    expect(formatStepsCount(483_951)).toBe('483,951');
    expect(formatStepsCount(7_682.4)).toBe('7,682');
    expect(formatStepsDistance(0)).toBe('0.00 km');
    expect(formatStepsDistance(371_160)).toBe('371.16 km');
    expect(formatStepsDistance(12_345)).toBe('12.35 km');
  });

  test('formats bucket hover readout with singular/plural step unit', () => {
    expect(formatBucketHover(makeBucket('12 Jan', '2026-01-12', 58_420, 44_820))).toBe(
      '12 Jan · 58,420 steps · 44.82 km',
    );
    expect(formatBucketHover(makeBucket('08:00', '2026-12-06', 1, 0.8, 8))).toBe(
      '08:00 · 1 step · 0.00 km',
    );
  });

  test('returns the four bottom KPI metrics in exact order', () => {
    const summary: StepsSummary = {
      source: 'monitoring',
      grouping: 'weekly',
      startDate: '2025-12-08',
      endDate: '2026-12-06',
      availableYears: [2026, 2025],
      totalSteps: 483_951,
      totalDistanceM: 371_160,
      avgDaily: 7_682,
      avgWeekly: 53_772,
      buckets: [],
    };
    expect(summaryMetrics(summary)).toEqual([
      { label: 'Total Steps', value: '483,951' },
      { label: 'Total Distance', value: '371.16 km' },
      { label: 'Avg Daily', value: '7,682' },
      { label: 'Avg Weekly', value: '53,772' },
    ]);
  });

  test('maps range and grouping to the expected chart subtitle', () => {
    expect(chartSubtitle('day1', 'daily')).toBe('Hourly Totals');
    expect(chartSubtitle('days7', 'daily')).toBe('Daily Totals');
    expect(chartSubtitle('weeks4', 'daily')).toBe('Daily Totals');
    expect(chartSubtitle('year1', 'weekly')).toBe('Weekly Totals');
    expect(chartSubtitle('year1', 'monthly')).toBe('Monthly Totals');
  });
});

describe('xAxisSplits and xAxisLabel', () => {
  test('handles empty and single-bucket arrays', () => {
    expect(xAxisSplits([], 'days7', 'daily')).toEqual([]);
    const one = [makeBucket('6 Dec', '2026-12-06', 5_000, 3_800)];
    expect(xAxisSplits(one, 'day1', 'daily')).toEqual([0]);
    expect(xAxisLabel(one[0], 'day1', 'daily')).toBe('6 Dec');
    expect(xAxisLabel(undefined, 'day1', 'daily')).toBe('');
  });

  test('ticks every 4 hours on a 24-hour day1 chart', () => {
    const hourly = Array.from({ length: 24 }, (_, hour) =>
      makeBucket(`${String(hour).padStart(2, '0')}:00`, '2026-12-06', hour * 100, hour * 75, hour),
    );
    expect(xAxisSplits(hourly, 'day1', 'daily')).toEqual([0, 4, 8, 12, 16, 20]);
    expect(xAxisLabel(hourly[8], 'day1', 'daily')).toBe('08:00');
  });

  test('ticks every day on days7 and weekly anchors plus last day on weeks4', () => {
    const days7 = Array.from({ length: 7 }, (_, i) =>
      makeBucket(`Day ${String(i)}`, addDays('2026-11-30', i), 1000, 800),
    );
    expect(xAxisSplits(days7, 'days7', 'daily')).toEqual([0, 1, 2, 3, 4, 5, 6]);

    const weeks4 = Array.from({ length: 28 }, (_, i) =>
      makeBucket(`Day ${String(i)}`, addDays('2026-11-09', i), 1000, 800),
    );
    expect(xAxisSplits(weeks4, 'weeks4', 'daily')).toEqual([0, 7, 14, 21, 27]);
  });

  test('ticks every month on year1 monthly and month transitions on year1 weekly', () => {
    const monthly = Array.from({ length: 12 }, (_, i) => {
      const m = String(i + 1).padStart(2, '0');
      return makeBucket(`M${m} 2026`, `2026-${m}-01`, 100_000, 75_000);
    });
    expect(xAxisSplits(monthly, 'year1', 'monthly')).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    expect(xAxisLabel(monthly[0], 'year1', 'monthly')).toBe('Jan');
    expect(xAxisLabel(monthly[11], 'year1', 'monthly')).toBe('Dec');

    // 52 weekly Mondays starting 2025-12-08 (Dec -> Jan at idx 4)
    const weekly = Array.from({ length: 52 }, (_, i) => {
      const date = addDays('2025-12-08', i * 7);
      return makeBucket(date, date, 50_000, 38_000);
    });
    const splits = xAxisSplits(weekly, 'year1', 'weekly');
    expect(splits).toHaveLength(12);
    expect(splits[0]).toBe(0);
    expect(splits[1]).toBe(4);
    expect(splits.map((idx) => xAxisLabel(weekly[idx], 'year1', 'weekly'))).toEqual([
      'Dec',
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
    ]);
  });

  test('avoids crowding index 0 on year1 weekly when next month starts within 2 bars', () => {
    // 2025-12-29 is followed immediately by 2026-01-05 at index 1.
    const weekly = Array.from({ length: 52 }, (_, i) => {
      const date = addDays('2025-12-29', i * 7);
      return makeBucket(date, date, 20_000, 15_000);
    });
    const splits = xAxisSplits(weekly, 'year1', 'weekly');
    expect(splits[0]).toBe(1);
    expect(xAxisLabel(weekly[splits[0] ?? 0], 'year1', 'weekly')).toBe('Jan');
  });
});

describe('chartData and chartOptions', () => {
  const buckets: StepsBucket[] = [
    makeBucket('30 Nov', '2026-11-30', 8_200, 6_300),
    makeBucket('1 Dec', '2026-12-01', 25_000, 19_250),
    makeBucket('2 Dec', '2026-12-02', 100_000, 76_400),
  ];
  const colours: StepsChartColours = {
    bar: 'rgb(1, 113, 227)',
    axis: 'rgb(90, 90, 90)',
    grid: 'rgb(220, 220, 220)',
  };
  const bars = (() => null) as unknown as uPlot.Series.PathBuilder;
  const chart = Object.create(null) as uPlot;

  test('builds aligned index and step arrays', () => {
    expect(chartData(buckets)).toEqual([
      [0, 1, 2],
      [8_200, 25_000, 100_000],
    ]);
  });

  test('formats Y-axis with thousand separators and starts Y scale at 0', () => {
    const opts = chartOptions(
      buckets,
      'days7',
      'daily',
      colours,
      { width: 640, height: 260 },
      bars,
    );
    const yValues = opts.axes?.[1]?.values;
    if (typeof yValues !== 'function') throw new Error('y values formatter required');
    expect(yValues(chart, [0, 25_000, 50_000, 75_000, 100_000], 1, 25_000, 25_000)).toEqual([
      '0',
      '25,000',
      '50,000',
      '75,000',
      '100,000',
    ]);

    const yRange = opts.scales?.y?.range;
    if (typeof yRange !== 'function') throw new Error('y range function required');
    expect(yRange(chart, 10, 100_000, 'y')).toEqual([0, 100_000]);
    expect(yRange(chart, 0, 13_200, 'y')).toEqual([0, 15_000]);
    expect(yRange(chart, 0, 0, 'y')).toEqual([0, 4]);
    expect(opts.scales?.x).toEqual({ time: false, range: [-0.5, 2.5] });

    // Top axis tick must always sit at or above the highest bar (e.g. 13,200 -> 15,000).
    const ticks13200 = yAxisTicks(13_200);
    expect(ticks13200.max).toBe(15_000);
    expect(ticks13200.splits.at(-1)).toBe(15_000);
    expect(ticks13200.splits).toEqual([0, 2_500, 5_000, 7_500, 10_000, 12_500, 15_000]);
  });

  test('configures bar series, hover value readout, and setCursor callback', () => {
    const onHover = vi.fn<(idx: number | null) => void>();
    const opts = chartOptions(
      buckets,
      'days7',
      'daily',
      colours,
      { width: 640, height: 260 },
      bars,
      onHover,
    );
    expect(opts.legend).toEqual({ show: false });
    expect(opts.series[1]).toMatchObject({
      label: 'Total Steps',
      fill: colours.bar,
      stroke: colours.bar,
      paths: bars,
    });

    const xValue = opts.series[0]?.value;
    const yValue = opts.series[1]?.value;
    if (typeof xValue !== 'function' || typeof yValue !== 'function') {
      throw new Error('series value formatters required');
    }
    expect(xValue(chart, 1, 0, 1)).toBe('1 Dec');
    expect(xValue(chart, 0, 0, null)).toBe('');
    expect(yValue(chart, 25_000, 1, 1)).toBe('1 Dec · 25,000 steps · 19.25 km');
    expect(yValue(chart, 0, 1, null)).toBe('');

    const setCursor = opts.hooks?.setCursor?.[0];
    if (setCursor === undefined) throw new Error('setCursor hook required');
    const cursorChart = Object.create(null) as uPlot;
    Object.defineProperty(cursorChart, 'cursor', { value: { idx: 2 }, configurable: true });
    setCursor(cursorChart);
    Object.defineProperty(cursorChart, 'cursor', { value: { idx: null }, configurable: true });
    setCursor(cursorChart);
    expect(onHover).toHaveBeenNthCalledWith(1, 2);
    expect(onHover).toHaveBeenNthCalledWith(2, null);
  });
});

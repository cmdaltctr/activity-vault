import { describe, expect, test, vi } from 'vitest';

import type { HydrationPoint } from '../../../ipc/bindings/HydrationPoint';
import type { HydrationSummary } from '../../../ipc/bindings/HydrationSummary';
import { DASH } from '../../../shared/lib/units';
import {
  buildHydrationModel,
  chartData,
  chartOptions,
  formatMl,
  HYDRATION_TOKENS,
  hoverReadout,
  summaryTiles,
  yAxisMax,
} from './hydration';

const COLOURS = {
  intake: 'rgb(1, 113, 227)',
  estimated: 'rgb(230, 120, 20)',
  measured: 'rgb(130, 60, 200)',
  axis: 'rgb(100, 100, 100)',
  grid: 'rgb(220, 220, 220)',
};

function point(
  date: string,
  intakeMl: number | null,
  estimatedSweatLossMl: number | null = null,
  measuredSweatLossMl: number | null = null,
): HydrationPoint {
  const day = Number(date.slice(8));
  return {
    label: `${String(day)} Mar`,
    date,
    days: intakeMl === null ? 0 : 1,
    intakeMl,
    estimatedSweatLossMl,
    measuredSweatLossMl,
  };
}

function summary(overrides: Partial<HydrationSummary> = {}): HydrationSummary {
  return {
    hasData: true,
    granularity: 'daily',
    startDate: '2024-03-01',
    endDate: '2024-03-03',
    days: 2,
    avgIntakeMl: 2350,
    avgEstimatedSweatLossMl: 640,
    avgMeasuredSweatLossMl: null,
    points: [
      point('2024-03-01', 2000, 500),
      point('2024-03-02', null),
      point('2024-03-03', 2700, 780),
    ],
    ...overrides,
  };
}

describe('formatMl', () => {
  test('rounds to whole millilitres with a thousands separator', () => {
    expect(formatMl(2349.6)).toBe('2,350 ml');
    expect(formatMl(0)).toBe('0 ml');
  });

  test('a missing value is a dash', () => {
    expect(formatMl(null)).toBe(DASH);
  });
});

describe('yAxisMax', () => {
  test('rounds up to 500 ml steps, at least one step', () => {
    expect(yAxisMax([])).toBe(500);
    expect(yAxisMax([null, 0])).toBe(500);
    expect(yAxisMax([500])).toBe(500);
    expect(yAxisMax([501, null])).toBe(1000);
    expect(yAxisMax([4000])).toBe(4000);
  });

  test('switches to 1,000 ml steps above 4 litres', () => {
    expect(yAxisMax([4001])).toBe(5000);
    expect(yAxisMax([6000])).toBe(6000);
  });
});

describe('summaryTiles', () => {
  test('lists the averages and the logged days, with a dash for missing values', () => {
    expect(summaryTiles(summary())).toEqual([
      { label: 'Average intake', value: '2,350 ml' },
      { label: 'Average estimated sweat loss', value: '640 ml' },
      { label: 'Average measured sweat loss', value: DASH },
      { label: 'Days logged', value: '2' },
    ]);
  });
});

describe('buildHydrationModel', () => {
  test('keeps every bucket in order, with gaps as null', () => {
    const model = buildHydrationModel(summary());
    expect(model).toEqual({
      indices: [0, 1, 2],
      labels: ['1 Mar', '2 Mar', '3 Mar'],
      dates: ['2024-03-01', '2024-03-02', '2024-03-03'],
      granularity: 'daily',
      intake: [2000, null, 2700],
      estimated: [500, null, 780],
      measured: [null, null, null],
      hasMeasured: false,
    });
  });

  test('notes when any measured sweat loss exists', () => {
    const model = buildHydrationModel(summary({ points: [point('2024-03-01', 2000, null, 300)] }));
    expect(model?.hasMeasured).toBe(true);
  });

  test('is null when the range has nothing to plot', () => {
    expect(buildHydrationModel(summary({ points: [] }))).toBeNull();
    expect(buildHydrationModel(summary({ points: [point('2024-03-02', null)] }))).toBeNull();
  });

  test('plots a range with only sweat loss', () => {
    const model = buildHydrationModel(summary({ points: [point('2024-03-01', null, 450)] }));
    expect(model?.estimated).toEqual([450]);
  });
});

describe('chartData and chartOptions', () => {
  const model = buildHydrationModel(summary());
  if (model === null) throw new Error('model expected');

  test('chartData is index, intake, estimated (and measured when present)', () => {
    expect(chartData(model)).toEqual([
      [0, 1, 2],
      [2000, null, 2700],
      [500, null, 780],
    ]);
    const withMeasured = { ...model, hasMeasured: true, measured: [1, null, 2] };
    expect(chartData(withMeasured)).toEqual([
      [0, 1, 2],
      [2000, null, 2700],
      [500, null, 780],
      [1, null, 2],
    ]);
  });

  test('series match the data columns and use the resolved colours', () => {
    const onCursor = vi.fn();
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 600, height: 220 },
      onCursor,
    });
    expect(options.width).toBe(600);
    expect(options.height).toBe(220);
    expect(options.series.map((s) => s.label)).toEqual(['Date', 'Intake', 'Estimated sweat loss']);
    expect(options.series[1]?.stroke).toBe(COLOURS.intake);
    expect(options.series[2]?.stroke).toBe(COLOURS.estimated);
    expect(options.series[1]?.spanGaps).toBe(false);
    expect(options.scales?.x?.range).toEqual([-0.4, 2.4]);
    expect(options.scales?.y?.range).toEqual([0, 3000]);
    const withMeasured = chartOptions({
      model: { ...model, hasMeasured: true, measured: [100, null, 3100] },
      colours: COLOURS,
      size: { width: 600, height: 220 },
      onCursor,
    });
    expect(withMeasured.series.map((s) => s.label)).toContain('Measured sweat loss');
    expect(withMeasured.series[3]?.stroke).toBe(COLOURS.measured);
    expect(withMeasured.scales?.y?.range).toEqual([0, 3500]);
    expect(withMeasured.series[1]?.points?.size).toBe(6);
  });

  test('large values tick every litre, weekly points are smaller, and long ranges thin labels', () => {
    const long = {
      ...model,
      granularity: 'weekly' as const,
      indices: Array.from({ length: 20 }, (_, i) => i),
      labels: Array.from({ length: 20 }, (_, i) => String(i)),
      intake: Array.from({ length: 20 }, () => 4500),
      estimated: Array.from({ length: 20 }, () => null),
    };
    const options = chartOptions({
      model: long,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: vi.fn(),
    });
    const ySplits = options.axes?.[1]?.splits as (u: unknown) => number[];
    expect(ySplits(null)).toEqual([0, 1000, 2000, 3000, 4000, 5000]);
    const xSplits = options.axes?.[0]?.splits as (u: unknown) => number[];
    expect(xSplits(null)).toEqual([0, 3, 6, 9, 12, 15, 18]);
    expect(options.series[1]?.points?.size).toBe(5);
    const series = options.series[1];
    const value = series?.value as (u: unknown, raw: number | null) => string;
    expect(value(null, 4500)).toBe('4,500 ml');
    expect(value(null, null)).toBe(DASH);
    expect(options.legend?.show).toBe(false);
  });

  test('ten buckets keep every label', () => {
    const ten = { ...model, indices: Array.from({ length: 10 }, (_, i) => i) };
    const options = chartOptions({
      model: ten,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: vi.fn(),
    });
    const xSplits = options.axes?.[0]?.splits as (u: unknown) => number[];
    expect(xSplits(null)).toHaveLength(10);
  });

  test('the cursor hook reports the hovered index, or null when it leaves', () => {
    const onCursor = vi.fn();
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor,
    });
    const hook = options.hooks?.setCursor?.[0];
    hook?.({ cursor: { idx: 2 } } as never);
    hook?.({ cursor: { idx: null } } as never);
    expect(onCursor.mock.calls).toEqual([[2], [null]]);
  });

  test('the y axis labels are whole millilitres', () => {
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: vi.fn(),
    });
    const yAxis = options.axes?.[1];
    const values = yAxis?.values as (u: unknown, ticks: number[]) => string[];
    expect(values(null, [0, 1500])).toEqual(['0', '1,500']);
    const splits = yAxis?.splits as (u: unknown) => number[];
    expect(splits(null)).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000]);
    const xAxis = options.axes?.[0];
    const xValues = xAxis?.values as (u: unknown, ticks: number[]) => string[];
    expect(xValues(null, [0, 2, 5])).toEqual(['1 Mar', '3 Mar', '']);
  });

  test('tokens are Astryx data colours', () => {
    expect(HYDRATION_TOKENS.intake).toBe('--color-data-categorical-blue');
    expect(HYDRATION_TOKENS.estimated).toBe('--color-data-categorical-orange');
  });
});

describe('hoverReadout', () => {
  const model = buildHydrationModel(summary());
  if (model === null) throw new Error('model expected');

  test('formats the hovered day', () => {
    expect(hoverReadout(model, 0)).toEqual({
      period: '1 Mar',
      intake: '2,000 ml',
      estimated: '500 ml',
      measured: DASH,
    });
    expect(hoverReadout(model, 1)?.intake).toBe(DASH);
  });

  test('says "Week of" for weekly buckets', () => {
    expect(hoverReadout({ ...model, granularity: 'weekly' }, 0)?.period).toBe('Week of 1 Mar');
  });

  test('is null when idle or outside the data', () => {
    expect(hoverReadout(model, null)).toBeNull();
    expect(hoverReadout(model, -1)).toBeNull();
    expect(hoverReadout(model, 3)).toBeNull();
  });
});

describe('mutation guards', () => {
  test('a bucket with only intake, or only measured sweat loss, is plotted', () => {
    expect(buildHydrationModel(summary({ points: [point('2024-03-01', 2000)] }))).not.toBeNull();
    expect(
      buildHydrationModel(summary({ points: [point('2024-03-01', null, null, 300)] }))?.measured,
    ).toEqual([300]);
  });

  test('one measured bucket is enough to show the measured series', () => {
    const model = buildHydrationModel(
      summary({ points: [point('2024-03-01', 2000), point('2024-03-02', 2100, null, 250)] }),
    );
    expect(model?.hasMeasured).toBe(true);
    expect(model === null ? null : hoverReadout(model, 1)?.measured).toBe('250 ml');
  });

  test('a 4-litre scale still ticks every 500 ml', () => {
    const model = buildHydrationModel(summary({ points: [point('2024-03-01', 4000)] }));
    if (model === null) throw new Error('model expected');
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: vi.fn(),
    });
    const splits = options.axes?.[1]?.splits as (u: unknown) => number[];
    expect(splits(null)).toHaveLength(9);
  });

  test('the chart shows points, an index x scale, y grid lines only and no drag zoom', () => {
    const model = buildHydrationModel(summary());
    if (model === null) throw new Error('model expected');
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: vi.fn(),
    });
    expect(options.series[1]?.points?.show).toBe(true);
    expect(options.scales?.x?.time).toBe(false);
    expect(options.axes?.[0]).toMatchObject({ grid: { show: false }, ticks: { show: false } });
    expect(options.axes?.[1]).toMatchObject({
      grid: { show: true, stroke: COLOURS.grid, width: 1 },
      ticks: { show: false },
    });
    expect(options.cursor).toEqual({ drag: { x: false, y: false, setScale: false } });
  });
});

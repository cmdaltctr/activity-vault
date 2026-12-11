import { describe, expect, it } from 'vitest';

import type { SleepPoint } from '../../../ipc/bindings/SleepPoint';
import type { SleepSummary } from '../../../ipc/bindings/SleepSummary';
import {
  buildSleepModel,
  SLEEP_STAGES,
  chartOptions,
  hoverReadout,
  stackedData,
  xSplits,
  yAxisMax,
} from './chart';

const HOUR = 3600;

function point(date: string, stages: Partial<SleepPoint> = {}): SleepPoint {
  return {
    label: date.slice(5),
    date,
    nights: 1,
    deepS: HOUR,
    lightS: 4 * HOUR,
    remS: 2 * HOUR,
    awakeS: HOUR / 2,
    ...stages,
  };
}

const GAP = { nights: 0, deepS: null, lightS: null, remS: null, awakeS: null };

function summary(points: SleepPoint[], granularity: SleepSummary['granularity'] = 'daily') {
  return {
    granularity,
    startDate: points[0]?.date ?? '2024-03-01',
    endDate: points.at(-1)?.date ?? '2024-03-01',
    nights: points.filter((p) => p.nights > 0).length,
    avgTotalS: null,
    avgDeepS: null,
    avgLightS: null,
    avgRemS: null,
    avgAwakeS: null,
    night: null,
    points,
    availableYears: [],
  } satisfies SleepSummary;
}

const COLOURS = {
  stages: { deep: 'd', light: 'l', rem: 'r', awake: 'a' },
  axis: 'x',
  grid: 'g',
};

describe('buildSleepModel', () => {
  it('is null when no bucket has a night', () => {
    expect(buildSleepModel(summary([]))).toBeNull();
    expect(buildSleepModel(summary([point('2024-03-01', GAP)]))).toBeNull();
  });

  it('ignores stage values in a bucket that has no night', () => {
    const model = buildSleepModel(
      summary([point('2024-03-01'), point('2024-03-02', { nights: 0 })]),
    );
    expect(model?.hours.light).toEqual([4, null]);
    expect(model?.hasNight).toEqual([true, false]);
  });

  it('keeps every bucket in hours and drops REM when no bucket has it', () => {
    const model = buildSleepModel(
      summary([point('2024-03-01', { remS: null }), point('2024-03-02', GAP)]),
    );
    expect(model?.stages.map((s) => s.key)).toEqual(['deep', 'light', 'awake']);
    expect(model?.hours.deep).toEqual([1, null]);
    expect(model?.hours.awake).toEqual([0.5, null]);
    expect(model?.indices).toEqual([0, 1]);
    expect(model?.dates).toEqual(['2024-03-01', '2024-03-02']);
  });

  it('keeps REM when any bucket has it', () => {
    const model = buildSleepModel(
      summary([point('2024-03-01', { remS: null }), point('2024-03-02')]),
    );
    expect(model?.stages.map((s) => s.key)).toEqual(['deep', 'light', 'rem', 'awake']);
    expect(model?.hours.rem).toEqual([null, 2]);
  });
});

describe('SLEEP_STAGES', () => {
  it('lists the stages bottom up, each badge matching its bar colour', () => {
    expect(SLEEP_STAGES.map((s) => [s.key, s.label, s.badge, s.token])).toEqual([
      ['deep', 'Deep', 'blue', '--color-data-categorical-blue'],
      ['light', 'Light', 'cyan', '--color-data-categorical-cyan'],
      ['rem', 'REM', 'purple', '--color-data-categorical-purple'],
      ['awake', 'Awake', 'orange', '--color-data-categorical-orange'],
    ]);
  });
});

describe('stackedData', () => {
  it('stacks deep, light, REM, awake and lists the top stack first', () => {
    const model = buildSleepModel(summary([point('2024-03-01'), point('2024-03-02', GAP)]));
    if (model === null) throw new Error('no model');
    // Top first so the shorter stacks draw over the taller ones.
    expect(stackedData(model)).toEqual([
      [0, 1],
      [7.5, null],
      [7, null],
      [5, null],
      [1, null],
    ]);
  });

  it('draws a night whose deep sleep is missing, and never a bucket with no night', () => {
    const model = buildSleepModel(
      summary([point('2024-03-01', { deepS: null }), point('2024-03-02', { ...GAP, deepS: 60 })]),
    );
    if (model === null) throw new Error('no model');
    expect(model.hours.deep).toEqual([null, null]);
    expect(stackedData(model)).toEqual([
      [0, 1],
      [6.5, null],
      [6, null],
      [4, null],
      [0, null],
    ]);
  });

  it('counts a missing stage as zero inside a night', () => {
    const model = buildSleepModel(summary([point('2024-03-01', { remS: null, lightS: null })]));
    if (model === null) throw new Error('no model');
    expect(stackedData(model)).toEqual([[0], [1.5], [1], [1]]);
  });
});

describe('yAxisMax', () => {
  it('rounds the tallest night up to 2 hours with a 10 hour floor', () => {
    const short = buildSleepModel(summary([point('2024-03-01')]));
    const long = buildSleepModel(summary([point('2024-03-01', { lightS: 9 * HOUR })]));
    const exact = buildSleepModel(
      summary([point('2024-03-01', { lightS: 8.5 * HOUR, remS: 2 * HOUR })]),
    );
    if (short === null || long === null || exact === null) throw new Error('no model');
    expect(yAxisMax(short)).toBe(10);
    expect(yAxisMax(long)).toBe(14);
    expect(yAxisMax(exact)).toBe(12);
  });
});

describe('xSplits', () => {
  it('shows every bucket up to 10 and thins longer series', () => {
    const days = (n: number) =>
      Array.from({ length: n }, (_, i) => point(`2024-03-${String(i + 1).padStart(2, '0')}`));
    const ten = buildSleepModel(summary(days(10)));
    const eleven = buildSleepModel(summary(days(11)));
    const twentyEight = buildSleepModel(summary(days(28)));
    if (ten === null || eleven === null || twentyEight === null) throw new Error('no model');
    expect(xSplits(ten)).toHaveLength(10);
    expect(xSplits(eleven)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(xSplits(twentyEight)).toEqual([0, 4, 8, 12, 16, 20, 24]);
    const options = chartOptions({
      model: twentyEight,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: () => undefined,
    });
    const splits = options.axes?.[0]?.splits;
    expect(typeof splits === 'function' ? splits({} as never, 0, 0, 1, 0, 0) : null).toEqual(
      xSplits(twentyEight),
    );
  });
});

describe('chartOptions', () => {
  it('draws one bar series per shown stage in the stage colours, top first', () => {
    const model = buildSleepModel(summary([point('2024-03-01', { remS: null })]));
    if (model === null) throw new Error('no model');
    const cursor: (number | null)[] = [];
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 600, height: 260 },
      onCursor: (i) => cursor.push(i),
    });
    expect(options.series.slice(1).map((s) => [s.label, s.fill])).toEqual([
      ['Awake', 'a'],
      ['Light', 'l'],
      ['Deep', 'd'],
    ]);
    expect(options.scales?.y?.range).toEqual([0, 10]);
    expect(options.scales?.x?.range).toEqual([-0.5, 0.5]);
    expect([options.width, options.height]).toEqual([600, 260]);
    const axes = options.axes ?? [];
    expect(axes[1]?.stroke).toBe('x');
    expect(axes[1]?.grid?.stroke).toBe('g');
    const setCursor = options.hooks?.setCursor?.[0];
    setCursor?.({ cursor: { idx: 0 } } as never);
    setCursor?.({ cursor: {} } as never);
    expect(cursor).toEqual([0, null]);
  });

  it('draws flat filled bars with no legend, drag, x grid or ticks', () => {
    const model = buildSleepModel(summary([point('2024-03-01')]));
    if (model === null) throw new Error('no model');
    const bars = () => null;
    const base = { model, colours: COLOURS, size: { width: 1, height: 1 }, onCursor: () => 0 };
    const options = chartOptions({ ...base, bars });
    expect(options).toMatchObject({
      legend: { show: false },
      scales: { x: { time: false } },
      cursor: { drag: { x: false, y: false, setScale: false } },
      axes: [
        { grid: { show: false }, ticks: { show: false } },
        { size: 44, grid: { show: true, width: 1 }, ticks: { show: false } },
      ],
    });
    expect(options.series[0]).toEqual({});
    for (const series of options.series.slice(1)) {
      expect(series).toMatchObject({ width: 0, points: { show: false }, paths: bars });
    }
    expect(chartOptions(base).series[1]).not.toHaveProperty('paths');
  });

  it('labels the hour axis and the bucket axis', () => {
    const model = buildSleepModel(summary([point('2024-03-01'), point('2024-03-02')]));
    if (model === null) throw new Error('no model');
    const options = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 1, height: 1 },
      onCursor: () => undefined,
    });
    const [xAxis, yAxis] = options.axes ?? [];
    const values = (axis: typeof xAxis, ticks: number[]) =>
      typeof axis?.values === 'function' ? axis.values({} as never, ticks, 0, 0, 0) : null;
    expect(values(yAxis, [0, 2])).toEqual(['0h', '2h']);
    expect(values(xAxis, [0, 1, 5])).toEqual(['03-01', '03-02', '']);
    const splits = yAxis?.splits;
    expect(typeof splits === 'function' ? splits({} as never, 0, 0, 10, 0, 0) : null).toEqual([
      0, 2, 4, 6, 8, 10,
    ]);
  });
});

describe('hoverReadout', () => {
  it('is null when idle or off the series', () => {
    const model = buildSleepModel(summary([point('2024-03-01')]));
    if (model === null) throw new Error('no model');
    expect(hoverReadout(model, null)).toBeNull();
    expect(hoverReadout(model, -1)).toBeNull();
    expect(hoverReadout(model, 3)).toBeNull();
  });

  it('names the period by granularity and each stage as h:mm', () => {
    const daily = buildSleepModel(summary([point('2024-03-01', { remS: null })]));
    const weekly = buildSleepModel(summary([point('2024-02-26')], 'weekly'));
    const monthly = buildSleepModel(
      summary([{ ...point('2024-03-01'), label: 'Mar 2024' }], 'monthly'),
    );
    if (daily === null || weekly === null || monthly === null) throw new Error('no model');
    expect(hoverReadout(daily, 0)).toEqual({
      period: '1 Mar 2024',
      values: [
        { label: 'Deep', value: '1:00' },
        { label: 'Light', value: '4:00' },
        { label: 'Awake', value: '0:30' },
      ],
    });
    expect(hoverReadout(weekly, 0)?.period).toBe('Week of 26 Feb 2024');
    expect(hoverReadout(monthly, 0)?.period).toBe('Mar 2024');
  });

  it('shows a dash for a bucket with no night', () => {
    const model = buildSleepModel(summary([point('2024-03-01'), point('2024-03-02', GAP)]));
    if (model === null) throw new Error('no model');
    expect(hoverReadout(model, 1)?.values.map((v) => v.value)).toEqual(['–', '–', '–', '–']);
  });
});

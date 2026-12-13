import { describe, expect, test, vi } from 'vitest';

import type { HeartRatePoint } from '../../../ipc/bindings/HeartRatePoint';
import type { HeartRateSummary } from '../../../ipc/bindings/HeartRateSummary';
import {
  buildChartModel,
  chartData,
  chartOptions,
  formatMinuteOfDay,
  HEART_RATE_TOKENS,
  hoverReadout,
  yAxisMax,
  yAxisSplits,
} from './chart';

const COLOURS = {
  resting: 'rgb(1, 113, 227)',
  high: 'rgb(215, 45, 55)',
  axis: 'rgb(100, 100, 100)',
  grid: 'rgb(220, 220, 220)',
};

function summary(overrides: Partial<HeartRateSummary>): HeartRateSummary {
  return {
    source: 'monitoring',
    granularity: 'weekly',
    startDate: '2026-11-30',
    endDate: '2026-12-06',
    availableYears: [2026, 2025],
    avgResting: 58,
    avgHigh: 132,
    points: [],
    ...overrides,
  };
}

const onCursor = (): void => undefined;

function intradayPoint(minuteOfDay: number, value: number): HeartRatePoint {
  const label = formatMinuteOfDay(minuteOfDay);
  return { date: '2026-12-06', label, minuteOfDay, resting: null, high: null, value };
}

function dailyPoint(
  date: string,
  label: string,
  resting: number | null,
  high: number | null,
): HeartRatePoint {
  return { date, label, minuteOfDay: null, resting, high, value: null };
}

describe('buildChartModel', () => {
  test('returns null for empty sources or points without plottable values', () => {
    expect(buildChartModel(summary({ source: 'empty', points: [] }), 'year1')).toBeNull();
    expect(
      buildChartModel(
        summary({ points: [dailyPoint('2026-12-06', '6 Dec', null, null)] }),
        'days7',
      ),
    ).toBeNull();
    expect(
      buildChartModel(
        summary({
          points: [
            {
              label: '08:00',
              date: '2026-12-06',
              minuteOfDay: 480,
              resting: null,
              high: null,
              value: null,
            },
          ],
        }),
        'day1',
      ),
    ).toBeNull();
  });

  test('builds sorted, deduplicated intraday series for day1', () => {
    const model = buildChartModel(
      summary({
        startDate: '2026-12-06',
        endDate: '2026-12-06',
        points: [
          {
            label: '12:30',
            date: '2026-12-06',
            minuteOfDay: 750,
            resting: null,
            high: null,
            value: 88,
          },
          {
            label: '06:00',
            date: '2026-12-06',
            minuteOfDay: 360,
            resting: null,
            high: null,
            value: 54,
          },
          {
            label: '06:00',
            date: '2026-12-06',
            minuteOfDay: 360,
            resting: null,
            high: null,
            value: 62,
          },
        ],
      }),
      'day1',
    );
    // The 6.5 hours between the two samples get a null point, so the line breaks there.
    expect(model).toEqual({
      kind: 'intraday',
      minutes: [360, 361, 750],
      values: [62, null, 88],
      labels: ['06:00', '06:01', '12:30'],
      date: '2026-12-06',
    });
    if (model === null) throw new Error('expected intraday model');
    expect(chartData(model)).toEqual([
      [360, 361, 750],
      [62, null, 88],
    ]);
  });

  test('breaks the 1 Day line where samples are more than 30 minutes apart', () => {
    const model = buildChartModel(
      summary({
        startDate: '2026-12-06',
        endDate: '2026-12-06',
        points: [
          intradayPoint(360, 60),
          intradayPoint(361, 62),
          // 30 minutes after the last sample: still one line.
          intradayPoint(391, 70),
          // 31 minutes later: the watch was off, so a gap.
          intradayPoint(422, 75),
          intradayPoint(900, 80),
        ],
      }),
      'day1',
    );
    if (model === null || model.kind !== 'intraday') throw new Error('expected intraday model');
    expect(model.minutes).toEqual([360, 361, 391, 392, 422, 423, 900]);
    expect(model.values).toEqual([60, 62, 70, null, 75, null, 80]);
    expect(model.labels).toHaveLength(model.minutes.length);
    const opts = chartOptions({ model, colours: COLOURS, size: { width: 1, height: 1 }, onCursor });
    expect(opts.series[1]?.spanGaps).toBe(false);
  });

  test('gap points change neither the y scale, the sample dots nor the hover readout', () => {
    // Twelve samples, each 2 hours apart: eleven gaps, but still only twelve samples.
    const points = Array.from({ length: 12 }, (_, i) => intradayPoint(i * 120, 60 + i * 10));
    const model = buildChartModel(summary({ endDate: '2026-12-06', points }), 'day1');
    if (model === null || model.kind !== 'intraday') throw new Error('expected intraday model');
    expect(model.values.filter((v) => v !== null)).toHaveLength(12);
    const opts = chartOptions({ model, colours: COLOURS, size: { width: 1, height: 1 }, onCursor });
    expect(opts.scales?.y?.range).toEqual([0, yAxisMax([60, 170])]);
    expect(opts.series[1]?.points?.show).toBe(true);
    // Index 1 is the gap after the first sample: no reading, like an idle cursor.
    expect(model.values[1]).toBeNull();
    expect(hoverReadout(model, 1)).toBeNull();
    expect(hoverReadout(model, 2)).toMatchObject({ value: '70 bpm' });
  });

  test('builds Resting and High series for days7, weeks4 and year1', () => {
    const model = buildChartModel(
      summary({
        granularity: 'daily',
        points: [
          dailyPoint('2026-12-04', '4 Dec', 58, 128),
          dailyPoint('2026-12-05', '5 Dec', null, null),
          dailyPoint('2026-12-06', '6 Dec', 60, 142),
        ],
      }),
      'days7',
    );
    expect(model).toEqual({
      kind: 'range',
      range: 'days7',
      granularity: 'daily',
      indices: [0, 1, 2],
      resting: [58, null, 60],
      high: [128, null, 142],
      labels: ['4 Dec', '5 Dec', '6 Dec'],
      dates: ['2026-12-04', '2026-12-05', '2026-12-06'],
    });
    if (model === null) throw new Error('expected range model');
    expect(chartData(model)).toEqual([
      [0, 1, 2],
      [58, null, 60],
      [128, null, 142],
    ]);
  });
});

describe('scales, options and hover readout', () => {
  test('scales Y-axis in 35 bpm increments starting at 0 with a 140 floor', () => {
    expect(yAxisMax([55, 118, null])).toBe(140);
    expect(yAxisSplits(140)).toEqual([0, 35, 70, 105, 140]);
    expect(yAxisMax([60, 168])).toBe(175);
    expect(yAxisSplits(175)).toEqual([0, 35, 70, 105, 140, 175]);
    expect(yAxisMax([60, 195])).toBe(210);
  });

  test('formats minutes of day cleanly as HH:MM', () => {
    expect(formatMinuteOfDay(0)).toBe('00:00');
    expect(formatMinuteOfDay(485)).toBe('08:05');
    expect(formatMinuteOfDay(1440)).toBe('24:00');
  });

  test('builds multi-series uPlot options with Astryx token colours and cursor hook', () => {
    expect(HEART_RATE_TOKENS.resting).toBe('--color-data-categorical-blue');
    expect(HEART_RATE_TOKENS.high).toBe('--color-data-categorical-red');
    const model = buildChartModel(
      summary({
        points: [
          dailyPoint('2025-12-08', '8 Dec', 60, 125),
          dailyPoint('2026-01-05', '5 Jan', 59, 134),
        ],
      }),
      'year1',
    );
    if (model === null) throw new Error('expected range model');
    const onCursor = vi.fn();
    const opts = chartOptions({
      model,
      colours: COLOURS,
      size: { width: 640, height: 260 },
      onCursor,
    });
    expect(opts.series.map((s) => s.label)).toEqual(['Week', 'Resting', 'High']);
    expect(opts.series[1]?.stroke).toBe(COLOURS.resting);
    expect(opts.series[2]?.stroke).toBe(COLOURS.high);
    expect(opts.legend?.show).toBe(false);

    const setCursor = opts.hooks?.setCursor?.[0];
    expect(setCursor).toBeDefined();
    setCursor?.({ cursor: { idx: 1 } } as never);
    expect(onCursor).toHaveBeenCalledWith(1);
    setCursor?.({ cursor: { idx: null } } as never);
    expect(onCursor).toHaveBeenCalledWith(null);
  });

  test('hoverReadout formats intraday, daily, weekly and missing values', () => {
    const dayModel = buildChartModel(
      summary({
        startDate: '2026-12-06',
        endDate: '2026-12-06',
        points: [
          {
            label: '08:15',
            date: '2026-12-06',
            minuteOfDay: 495,
            resting: null,
            high: null,
            value: 64,
          },
        ],
      }),
      'day1',
    );
    if (dayModel === null) throw new Error('expected day model');
    expect(hoverReadout(dayModel, null)).toBeNull();
    expect(hoverReadout(dayModel, 0)).toEqual({
      kind: 'intraday',
      period: '6 Dec 2026, 08:15',
      value: '64 bpm',
    });

    const weekModel = buildChartModel(
      summary({
        points: [dailyPoint('2025-12-08', '8 Dec', 60, null)],
      }),
      'year1',
    );
    if (weekModel === null) throw new Error('expected year model');
    expect(hoverReadout(weekModel, 0)).toEqual({
      kind: 'range',
      period: 'Week of 8 Dec 2025',
      resting: '60 bpm',
      high: '–',
    });
  });
});

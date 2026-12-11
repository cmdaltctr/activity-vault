import { describe, expect, it } from 'vitest';

import type { TrainingLoadPoint } from '../../../ipc/bindings/TrainingLoadPoint';
import {
  buildLoadModel,
  buildVo2Model,
  chartData,
  chartOptions,
  loadReadout,
  loadSeries,
  shortDate,
  tickIndices,
  vo2Readout,
  vo2Series,
  yRange,
} from './chart';

const load = (date: string, sport: string, weeklyLoad: number): TrainingLoadPoint => ({
  date,
  sport,
  weeklyLoad,
  tunnelMin: 400,
  tunnelMax: 800,
});

describe('shortDate', () => {
  it('formats a day without the year', () => {
    expect(shortDate('2024-03-02')).toBe('2 Mar');
  });

  it('falls back to 1 January when the month or day is missing', () => {
    expect(shortDate('2024')).toBe('1 Jan');
    expect(shortDate('2024-03')).toBe('1 Mar');
  });
});

describe('buildVo2Model', () => {
  it('is null without points', () => {
    expect(buildVo2Model([])).toBeNull();
  });

  it('aligns one series per sport on the sorted dates', () => {
    const model = buildVo2Model([
      { date: '2024-03-02', sport: 'running', value: 52 },
      { date: '2024-03-01', sport: 'cycling', value: 55 },
      { date: '2024-03-02', sport: 'cycling', value: 56 },
      { date: '2024-03-02', sport: 'running', value: 53 },
    ]);
    expect(model).toEqual({
      dates: ['2024-03-01', '2024-03-02'],
      series: [
        { sport: 'cycling', values: [55, 56] },
        { sport: 'running', values: [null, 53] },
      ],
    });
    expect(
      model &&
        chartData(
          model.dates,
          model.series.map((s) => s.values),
        ),
    ).toEqual([
      [0, 1],
      [55, 56],
      [null, 53],
    ]);
  });
});

describe('buildLoadModel', () => {
  it('is null without points', () => {
    expect(buildLoadModel([])).toBeNull();
  });

  it('sorts dates that arrive out of order', () => {
    const model = buildLoadModel([
      load('2024-03-09', 'running', 540),
      load('2024-03-02', 'running', 620),
    ]);
    expect(model?.dates).toEqual(['2024-03-02', '2024-03-09']);
    expect(model?.load).toEqual([620, 540]);
  });

  it('keeps the last value listed for a date', () => {
    const model = buildLoadModel([
      load('2024-03-02', 'running', 620),
      { ...load('2024-03-02', 'cycling', 700), tunnelMin: null },
      load('2024-03-09', 'running', 540),
    ]);
    expect(model).toEqual({
      dates: ['2024-03-02', '2024-03-09'],
      load: [700, 540],
      tunnelMin: [null, 400],
      tunnelMax: [800, 800],
    });
  });
});

describe('yRange', () => {
  it('pads the values by a tenth and never goes below zero', () => {
    expect(yRange([50, 60, null])).toEqual([49, 61]);
    expect(yRange([0, 100])).toEqual([0, 110]);
  });

  it('gives a sensible range for one value or none', () => {
    expect(yRange([40])).toEqual([36, 44]);
    expect(yRange([0])).toEqual([0, 1]);
    expect(yRange([null])).toEqual([0, 1]);
    expect(yRange([Number.POSITIVE_INFINITY, 40])).toEqual([36, 44]);
  });
});

describe('tickIndices', () => {
  it('labels every point up to eight and thins longer series', () => {
    expect(tickIndices(3)).toEqual([0, 1, 2]);
    expect(tickIndices(8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(tickIndices(9)).toEqual([0, 2, 4, 6, 8]);
    expect(tickIndices(20)).toEqual([0, 3, 6, 9, 12, 15, 18]);
  });
});

describe('series', () => {
  it('draws VO2 Max per sport in its colour', () => {
    const series = vo2Series(
      { dates: ['2024-03-01'], series: [{ sport: 'running', values: [52] }] },
      () => 'rgb(9, 9, 9)',
    );
    expect(series).toEqual([
      { label: 'Date' },
      {
        label: 'Running',
        stroke: 'rgb(9, 9, 9)',
        width: 2,
        spanGaps: true,
        points: { show: true, size: 6, fill: 'rgb(9, 9, 9)', stroke: 'rgb(9, 9, 9)' },
      },
    ]);
  });

  it('draws the load over a shaded tunnel', () => {
    const { series, bands } = loadSeries({ load: 'rgb(1, 2, 3)', tunnel: 'rgb(4, 5, 6)' });
    const edge = { stroke: 'rgb(4, 5, 6)', width: 1, spanGaps: true, points: { show: false } };
    expect(series).toEqual([
      { label: 'Date' },
      { label: 'Optimal min', ...edge },
      { label: 'Optimal max', ...edge },
      {
        label: 'Load',
        stroke: 'rgb(1, 2, 3)',
        width: 2,
        spanGaps: true,
        points: { show: true, size: 6, fill: 'rgb(1, 2, 3)', stroke: 'rgb(1, 2, 3)' },
      },
    ]);
    expect(bands).toEqual([{ series: [2, 1], fill: 'rgba(4, 5, 6, 0.18)' }]);
  });
});

describe('readouts', () => {
  const vo2 = {
    dates: ['2024-03-01', '2024-03-02'],
    series: [
      { sport: 'cycling', values: [55, 56] },
      { sport: 'running', values: [null, 53] },
    ],
  };

  it('reads every sport at the hovered date', () => {
    expect(vo2Readout(vo2, 1)).toEqual({
      period: '2 Mar 2024',
      values: ['Cycling 56.0', 'Running 53.0'],
    });
    expect(vo2Readout(vo2, 0)?.values).toEqual(['Cycling 55.0', 'Running –']);
  });

  it('reads the load and tunnel at the hovered date', () => {
    const model = buildLoadModel([
      load('2024-03-02', 'running', 620),
      { ...load('2024-03-09', 'running', 540), tunnelMax: null },
      { ...load('2024-03-16', 'running', 500), tunnelMin: null },
    ]);
    expect(model && loadReadout(model, 0)).toEqual({
      period: '2 Mar 2024',
      values: ['Load 620', 'Optimal 400–800'],
    });
    expect(model && loadReadout(model, 1)?.values).toEqual(['Load 540', 'Optimal –']);
    expect(model && loadReadout(model, 2)?.values).toEqual(['Load 500', 'Optimal –']);
  });

  it('is null when idle or out of range', () => {
    expect(vo2Readout(vo2, null)).toBeNull();
    expect(vo2Readout(vo2, -1)).toBeNull();
    expect(vo2Readout(vo2, 2)).toBeNull();
    const model = buildLoadModel([load('2024-03-02', 'running', 620)]);
    expect(model && loadReadout(model, null)).toBeNull();
    expect(model && loadReadout(model, 1)).toBeNull();
  });
});

describe('chartOptions', () => {
  it('labels thinned dates, pads the value axis and reports the cursor', () => {
    const seen: (number | null)[] = [];
    const options = chartOptions({
      dates: ['2024-03-01', '2024-03-02'],
      values: [50, 60],
      series: vo2Series(
        { dates: ['2024-03-01', '2024-03-02'], series: [{ sport: 'running', values: [50, 60] }] },
        () => 'rgb(9, 9, 9)',
      ),
      bands: [],
      colours: { axis: 'rgb(1, 1, 1)', grid: 'rgb(2, 2, 2)' },
      size: { width: 640, height: 240 },
      onCursor: (index) => seen.push(index),
    });
    expect(options.scales?.x?.range).toEqual([-0.4, 1.4]);
    expect(options.scales?.y?.range).toEqual([49, 61]);
    const [x] = options.axes ?? [];
    const u = {} as never;
    const splits = typeof x?.splits === 'function' ? x.splits(u, 0, 0, 0, 0, 0) : [];
    expect(splits).toEqual([0, 1]);
    const labels = typeof x?.values === 'function' ? x.values(u, splits, 0, 0, 0) : [];
    expect(labels).toEqual(['1 Mar', '2 Mar']);
    expect(options).toMatchObject({
      width: 640,
      height: 240,
      legend: { show: false },
      scales: { x: { time: false } },
      axes: [
        { stroke: 'rgb(1, 1, 1)', grid: { show: false }, ticks: { show: false } },
        {
          stroke: 'rgb(1, 1, 1)',
          size: 48,
          grid: { show: true, stroke: 'rgb(2, 2, 2)', width: 1 },
          ticks: { show: false },
        },
      ],
      cursor: { drag: { x: false, y: false, setScale: false } },
    });
    options.hooks?.setCursor?.[0]?.({ cursor: { idx: 1 } } as never);
    options.hooks?.setCursor?.[0]?.({ cursor: {} } as never);
    expect(seen).toEqual([1, null]);
  });
});

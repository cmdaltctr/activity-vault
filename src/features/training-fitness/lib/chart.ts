// Chart models and uPlot options for VO2 Max and weekly load against the optimal load
// tunnel (task 3.3). Imports uPlot types only, so tests run without a canvas.
import type uPlot from 'uplot';

import type { TrainingLoadPoint } from '../../../ipc/bindings/TrainingLoadPoint';
import type { Vo2MaxPoint } from '../../../ipc/bindings/Vo2MaxPoint';
import { monthShort } from '../../../shared/lib/dates';
import { softFill } from '../../../shared/lib/tokens';
import { DASH, oneDecimal, whole } from '../../../shared/lib/units';
import { formatCalendarDate } from '../../../shared/lib/health-range';
import { sportLabel } from './summary';
import type { UplotChartBuilder } from '../../../shared/lib/use-uplot-chart';

/** Astryx token names read at runtime by `src/shared/lib/tokens.ts`. */
export const TREND_TOKENS = {
  load: '--color-data-categorical-blue',
  tunnel: '--color-data-categorical-green',
  axis: '--color-text-secondary',
  grid: '--color-border',
} as const;

/** Most X-axis labels shown before they are thinned. */
const MAX_TICKS = 8;

export interface Vo2Model {
  dates: string[];
  series: { sport: string; values: (number | null)[] }[];
}

export interface LoadModel {
  dates: string[];
  load: number[];
  tunnelMin: (number | null)[];
  tunnelMax: (number | null)[];
}

/** Builds a chart for `model` at `size`. Called after a theme change, so it may read tokens. */
export type TrendChartBuilder<M> = UplotChartBuilder<M>;

export interface Readout {
  period: string;
  values: string[];
}

/** `YYYY-MM-DD` as "2 Mar". */
export function shortDate(iso: string): string {
  const [, month = '1', day = '1'] = iso.split('-');
  return `${String(Number(day))} ${monthShort(Number(month))}`;
}

/** One series per sport on the shared sorted dates; the last value of a day wins. */
export function buildVo2Model(points: readonly Vo2MaxPoint[]): Vo2Model | null {
  if (points.length === 0) return null;
  const dates = [...new Set(points.map((p) => p.date))].sort();
  const sports = [...new Set(points.map((p) => p.sport))].sort();
  const series = sports.map((sport) => {
    const byDate = new Map<string, number>();
    for (const p of points) if (p.sport === sport) byDate.set(p.date, p.value);
    return { sport, values: dates.map((d) => byDate.get(d) ?? null) };
  });
  return { dates, series };
}

/** One load per date, the last one listed, oldest first. */
export function buildLoadModel(points: readonly TrainingLoadPoint[]): LoadModel | null {
  if (points.length === 0) return null;
  const byDate = new Map<string, TrainingLoadPoint>();
  for (const p of points) byDate.set(p.date, p);
  const ordered = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return {
    dates: ordered.map((p) => p.date),
    load: ordered.map((p) => p.weeklyLoad),
    tunnelMin: ordered.map((p) => p.tunnelMin),
    tunnelMax: ordered.map((p) => p.tunnelMax),
  };
}

/** uPlot's columnar data: point indices, then each series. */
export function chartData(
  dates: readonly string[],
  columns: readonly (readonly (number | null)[])[],
): uPlot.AlignedData {
  return [dates.map((_, i) => i), ...columns.map((c) => [...c])];
}

/** The value axis: a tenth of padding each side, never below zero. */
export function yRange(values: readonly (number | null)[]): [number, number] {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (finite.length === 0) return [0, 1];
  const lo = Math.min(...finite);
  const hi = Math.max(...finite);
  const pad = (hi - lo) / 10 || Math.abs(hi) / 10 || 1;
  return [Math.max(0, Math.floor(lo - pad)), Math.ceil(hi + pad)];
}

/** Which point indices get an X-axis label. */
export function tickIndices(count: number): number[] {
  const stride = count <= MAX_TICKS ? 1 : Math.ceil(count / (MAX_TICKS - 1));
  const ticks: number[] = [];
  for (let i = 0; i < count; i += stride) ticks.push(i);
  return ticks;
}

const xSeries: uPlot.Series = { label: 'Date' };

/** A VO2 Max line per sport; `colourOf` reads the sport colour for the current theme. */
export function vo2Series(model: Vo2Model, colourOf: (sport: string) => string): uPlot.Series[] {
  return [
    xSeries,
    ...model.series.map(({ sport }) => {
      const stroke = colourOf(sport);
      return {
        label: sportLabel(sport),
        stroke,
        width: 2,
        spanGaps: true,
        points: { show: true, size: 6, fill: stroke, stroke },
      };
    }),
  ];
}

/** The weekly load line over the optimal tunnel, shaded between its edges. */
export function loadSeries(colours: { load: string; tunnel: string }): {
  series: uPlot.Series[];
  bands: uPlot.Band[];
} {
  const edge = { stroke: colours.tunnel, width: 1, spanGaps: true, points: { show: false } };
  return {
    series: [
      xSeries,
      { label: 'Optimal min', ...edge },
      { label: 'Optimal max', ...edge },
      {
        label: 'Load',
        stroke: colours.load,
        width: 2,
        spanGaps: true,
        points: { show: true, size: 6, fill: colours.load, stroke: colours.load },
      },
    ],
    bands: [{ series: [2, 1], fill: softFill(colours.tunnel, 0.18) ?? colours.tunnel }],
  };
}

interface OptionsInput {
  dates: readonly string[];
  values: readonly (number | null)[];
  series: uPlot.Series[];
  bands: uPlot.Band[];
  colours: { axis: string; grid: string };
  size: { width: number; height: number };
  onCursor: (index: number | null) => void;
}

/** uPlot options in Astryx token colours, with dated ticks and a hover hook. */
export function chartOptions(input: OptionsInput): uPlot.Options {
  const { dates, colours, onCursor } = input;
  const ticks = tickIndices(dates.length);
  return {
    ...input.size,
    legend: { show: false },
    scales: {
      x: { time: false, range: [-0.4, Math.max(dates.length - 1, 0) + 0.4] },
      y: { range: yRange(input.values) },
    },
    axes: [
      {
        stroke: colours.axis,
        grid: { show: false },
        ticks: { show: false },
        splits: () => ticks,
        values: (_u, splits) => splits.map((i) => shortDate(dates[i] ?? '')),
      },
      {
        stroke: colours.axis,
        size: 48,
        grid: { show: true, stroke: colours.grid, width: 1 },
        ticks: { show: false },
      },
    ],
    series: input.series,
    bands: input.bands,
    cursor: { drag: { x: false, y: false, setScale: false } },
    hooks: {
      setCursor: [
        (u) => {
          onCursor(u.cursor.idx ?? null);
        },
      ],
    },
  };
}

const oneDp = (v: number | null): string => (v === null ? DASH : oneDecimal.format(v));

function periodAt(dates: readonly string[], index: number | null): string | null {
  const date = index === null ? undefined : dates[index];
  return date === undefined ? null : formatCalendarDate(date);
}

/** The hovered date's VO2 Max per sport, or `null` when idle. */
export function vo2Readout(model: Vo2Model, index: number | null): Readout | null {
  const period = periodAt(model.dates, index);
  if (period === null || index === null) return null;
  return {
    period,
    values: model.series.map((s) => `${sportLabel(s.sport)} ${oneDp(s.values[index] ?? null)}`),
  };
}

/** The hovered date's load and tunnel, or `null` when idle. */
export function loadReadout(model: LoadModel, index: number | null): Readout | null {
  const period = periodAt(model.dates, index);
  if (period === null || index === null) return null;
  const min = model.tunnelMin[index] ?? null;
  const max = model.tunnelMax[index] ?? null;
  const tunnel = min === null || max === null ? DASH : `${whole.format(min)}–${whole.format(max)}`;
  return {
    period,
    values: [`Load ${whole.format(model.load[index] ?? 0)}`, `Optimal ${tunnel}`],
  };
}

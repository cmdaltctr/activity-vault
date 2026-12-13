// Data preparation and uPlot options for the Heart Rate chart. Imports uPlot types
// only, so pure unit tests run without DOM `matchMedia`.
import type uPlot from 'uplot';

import type { HealthGranularity } from '../../../ipc/bindings/HealthGranularity';
import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { HeartRateSummary } from '../../../ipc/bindings/HeartRateSummary';
import { monthShort } from '../../../shared/lib/dates';
import { softFill } from '../../../shared/lib/tokens';
import { formatHeartRate } from '../../../shared/lib/units';
import { formatCalendarDate } from '../../../shared/lib/health-range';

/** Astryx token names resolved at runtime by `src/shared/lib/tokens.ts`. */
export const HEART_RATE_TOKENS = {
  resting: '--color-data-categorical-blue',
  high: '--color-data-categorical-red',
  axis: '--color-text-secondary',
  grid: '--color-border',
} as const;

/** Plain CSS colours resolved from Astryx tokens for the current appearance. */
interface ChartColours {
  resting: string;
  high: string;
  axis: string;
  grid: string;
}

/**
 * Intraday samples across 00:00–23:59 for the `1 Day` range. A `null` value is a gap point
 * (see `MAX_JOINED_GAP_MINUTES`), so the line breaks where the watch was off.
 */
interface IntradayChartModel {
  kind: 'intraday';
  minutes: number[];
  values: (number | null)[];
  labels: string[];
  date: string;
}

/** Multi-day (`7 Days`, `4 Weeks`), weekly (`1 Year`), or monthly (`All`/multi-year) series. */
interface RangeChartModel {
  kind: 'range';
  range: Exclude<HealthRange, 'day1'>;
  granularity: Exclude<HealthGranularity, 'intraday'>;
  indices: number[];
  resting: (number | null)[];
  high: (number | null)[];
  labels: string[];
  dates: string[];
}

export type HeartRateChartModel = IntradayChartModel | RangeChartModel;

type HoverReadout =
  | { kind: 'intraday'; period: string; value: string }
  | { kind: 'range'; period: string; resting: string; high: string };

const Y_STEP = 35;
const Y_FLOOR = 140;
const DAY_SPLITS = [0, 240, 480, 720, 960, 1200, 1440];
/** Up to 12 samples on a day, each sample is drawn as a dot too. */
const MAX_DOTTED_SAMPLES = 12;

// Monitoring files hold a heart-rate sample every 1 to 2 minutes while the watch is worn,
// and steady stretches leave up to about 16 minutes between samples; a longer gap than 30
// minutes means the watch was off or not worn, so the 1 Day line breaks there.
const MAX_JOINED_GAP_MINUTES = 30;

/** Formats a minute offset (`0..1440`) as `HH:MM`. */
export function formatMinuteOfDay(minute: number): string {
  const clamped = Math.max(0, Math.round(minute));
  const hours = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mins = String(clamped % 60).padStart(2, '0');
  return `${hours}:${mins}`;
}

/** Builds a chart-ready model from a summary, or `null` when nothing can be plotted. */
export function buildChartModel(
  summary: HeartRateSummary,
  range: HealthRange,
): HeartRateChartModel | null {
  if (summary.source === 'empty' || summary.points.length === 0) return null;
  if (range === 'day1' || summary.granularity === 'intraday') return buildIntradayModel(summary);
  return buildRangeModel(summary, range, summary.granularity);
}

function buildIntradayModel(summary: HeartRateSummary): IntradayChartModel | null {
  const byMinute = new Map<number, number>();
  for (const point of summary.points) {
    if (point.minuteOfDay === null || point.value === null) continue;
    const prev = byMinute.get(point.minuteOfDay);
    byMinute.set(point.minuteOfDay, prev === undefined ? point.value : Math.max(prev, point.value));
  }
  if (byMinute.size === 0) return null;
  const minutes: number[] = [];
  const values: (number | null)[] = [];
  let previous: number | null = null;
  for (const minute of [...byMinute.keys()].sort((a, b) => a - b)) {
    if (previous !== null && minute - previous > MAX_JOINED_GAP_MINUTES) {
      // A null point just after the last sample: uPlot (`spanGaps: false`) breaks the line.
      minutes.push(previous + 1);
      values.push(null);
    }
    minutes.push(minute);
    values.push(byMinute.get(minute) ?? null);
    previous = minute;
  }
  const labels = minutes.map(formatMinuteOfDay);
  return { kind: 'intraday', minutes, values, labels, date: summary.endDate };
}

function buildRangeModel(
  summary: HeartRateSummary,
  range: Exclude<HealthRange, 'day1'>,
  granularity: Exclude<HealthGranularity, 'intraday'>,
): RangeChartModel | null {
  const hasAny = summary.points.some((point) => point.resting !== null || point.high !== null);
  if (!hasAny) return null;
  return {
    kind: 'range',
    range,
    granularity,
    indices: summary.points.map((_, i) => i),
    resting: summary.points.map((point) => point.resting),
    high: summary.points.map((point) => point.high),
    labels: summary.points.map((point) => point.label),
    dates: summary.points.map((point) => point.date),
  };
}

/** Converts a chart model to uPlot's columnar `AlignedData`. */
export function chartData(model: HeartRateChartModel): uPlot.AlignedData {
  if (model.kind === 'intraday') return [model.minutes, model.values];
  return [model.indices, model.resting, model.high];
}

/** Upper Y-axis bound rounded up to a 35 bpm step, with a 140 bpm minimum. */
export function yAxisMax(values: readonly (number | null)[]): number {
  let peak = Y_FLOOR;
  for (const value of values) {
    if (value !== null && Number.isFinite(value) && value > peak) peak = value;
  }
  return Math.ceil(peak / Y_STEP) * Y_STEP;
}

/** Horizontal grid tick values from `0` up to `max` in 35 bpm steps. */
export function yAxisSplits(max: number): number[] {
  const splits: number[] = [];
  for (let bpm = 0; bpm <= max; bpm += Y_STEP) splits.push(bpm);
  return splits;
}

function yearMonthSplits(dates: string[]): number[] {
  const splits: number[] = [];
  let lastMonth = '';
  for (let i = 0; i < dates.length; i += 1) {
    const monthKey = (dates[i] ?? '').slice(0, 7);
    if (monthKey === '' || monthKey === lastMonth) continue;
    lastMonth = monthKey;
    const prev = splits.at(-1);
    if (prev !== undefined && i - prev < 3) splits.pop();
    splits.push(i);
  }
  return splits;
}

/** Picks non-overlapping X-axis tick indices for daily, weekly, and monthly series. */
function rangeXSplits(model: RangeChartModel): number[] {
  if (model.granularity === 'weekly') return yearMonthSplits(model.dates);
  if (model.granularity === 'monthly') {
    const stride = Math.max(1, Math.ceil(model.indices.length / 10));
    return model.indices.filter((i) => i % stride === 0);
  }
  if (model.indices.length <= 10) return model.indices;
  const stride = Math.max(1, Math.ceil(model.indices.length / 8));
  return model.indices.filter((i) => i % stride === 0);
}

function rangeTickLabel(model: RangeChartModel, idx: number): string {
  if (model.granularity === 'weekly') {
    const month = Number((model.dates[idx] ?? '').split('-')[1] ?? '0');
    return month >= 1 && month <= 12 ? monthShort(month) : (model.labels[idx] ?? '');
  }
  return model.labels[idx] ?? '';
}

interface HeartRateChartOptionsInput {
  model: HeartRateChartModel;
  colours: ChartColours;
  size: { width: number; height: number };
  onCursor: (index: number | null) => void;
}

/** Builds uPlot options matching Astryx tokens, clean horizontal grid lines and hover hooks. */
export function chartOptions({
  model,
  colours,
  size,
  onCursor,
}: HeartRateChartOptionsInput): uPlot.Options {
  const allValues = model.kind === 'intraday' ? model.values : [...model.resting, ...model.high];
  const yMax = yAxisMax(allValues);
  const ySplits = yAxisSplits(yMax);
  const xRange: [number, number] =
    model.kind === 'intraday' ? [0, 1440] : [-0.4, Math.max(model.indices.length - 1, 0) + 0.4];

  return {
    width: size.width,
    height: size.height,
    legend: { show: false },
    scales: {
      x: { time: false, range: xRange },
      y: { range: [0, yMax] },
    },
    axes: [buildXAxis(model, colours), buildYAxis(ySplits, colours)],
    series: buildSeries(model, colours),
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

function buildXAxis(model: HeartRateChartModel, colours: ChartColours): uPlot.Axis {
  const base: uPlot.Axis = {
    stroke: colours.axis,
    grid: { show: false },
    ticks: { show: false },
  };
  if (model.kind === 'intraday') {
    return {
      ...base,
      splits: () => DAY_SPLITS,
      values: (_u, splits) => splits.map(formatMinuteOfDay),
    };
  }
  const splits = rangeXSplits(model);
  return {
    ...base,
    splits: () => splits,
    values: (_u, tickValues) => tickValues.map((idx) => rangeTickLabel(model, idx)),
  };
}

function buildYAxis(splits: number[], colours: ChartColours): uPlot.Axis {
  return {
    stroke: colours.axis,
    size: 48,
    grid: { show: true, stroke: colours.grid, width: 1 },
    ticks: { show: false },
    splits: () => splits,
    values: (_u, tickValues) => tickValues.map((bpm) => String(bpm)),
  };
}

function buildSeries(model: HeartRateChartModel, colours: ChartColours): uPlot.Series[] {
  if (model.kind === 'intraday') {
    const fill = softFill(colours.high);
    return [
      {
        label: 'Time',
        value: (_u, raw: number | null) => (raw === null ? '' : formatMinuteOfDay(raw)),
      },
      {
        label: 'Heart Rate',
        stroke: colours.high,
        ...(fill === undefined ? {} : { fill }),
        width: 2,
        spanGaps: false,
        points: {
          show: model.values.filter((value) => value !== null).length <= MAX_DOTTED_SAMPLES,
          size: 7,
          fill: colours.high,
          stroke: colours.high,
        },
        value: (_u, raw) => formatHeartRate(raw),
      },
    ];
  }
  const pointSize = model.granularity === 'daily' ? 6 : 5;
  const xLabel =
    model.granularity === 'weekly' ? 'Week' : model.granularity === 'monthly' ? 'Month' : 'Date';
  return [
    {
      label: xLabel,
      value: (_u, _raw, _seriesIdx, idx) => (idx === null ? '' : (model.labels[idx] ?? '')),
    },
    {
      label: 'Resting',
      stroke: colours.resting,
      width: 2,
      spanGaps: true,
      points: { show: true, size: pointSize, fill: colours.resting, stroke: colours.resting },
      value: (_u, raw) => formatHeartRate(raw),
    },
    {
      label: 'High',
      stroke: colours.high,
      width: 2,
      spanGaps: true,
      points: { show: true, size: pointSize, fill: colours.high, stroke: colours.high },
      value: (_u, raw) => formatHeartRate(raw),
    },
  ];
}

/** Formats the hovered point for the chart header readout, or `null` when idle. */
export function hoverReadout(
  model: HeartRateChartModel,
  index: number | null,
): HoverReadout | null {
  if (index === null || index < 0) return null;
  if (model.kind === 'intraday') {
    const label = model.labels[index];
    const value = model.values[index];
    // A gap point is no reading: the readout stays idle.
    if (label === undefined || value === undefined || value === null) return null;
    return {
      kind: 'intraday',
      period: `${formatCalendarDate(model.date)}, ${label}`,
      value: formatHeartRate(value),
    };
  }
  const date = model.dates[index];
  if (date === undefined) return null;
  const formatted = formatCalendarDate(date);
  const period =
    model.granularity === 'weekly'
      ? `Week of ${formatted}`
      : model.granularity === 'monthly'
        ? (model.labels[index] ?? formatted)
        : formatted;
  return {
    kind: 'range',
    period,
    resting: formatHeartRate(model.resting[index] ?? null),
    high: formatHeartRate(model.high[index] ?? null),
  };
}

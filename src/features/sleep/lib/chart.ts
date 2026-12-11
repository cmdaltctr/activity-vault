// Stacked sleep-stage bars for uPlot: model, columnar data, options and hover text. Imports
// uPlot types only, so tests run without a canvas; the hook passes the bar path builder in.
import type uPlot from 'uplot';

import type { HealthGranularity } from '../../../ipc/bindings/HealthGranularity';
import type { SleepPoint } from '../../../ipc/bindings/SleepPoint';
import type { SleepSummary } from '../../../ipc/bindings/SleepSummary';
import { formatDuration } from '../../../shared/lib/dates';
import { formatCalendarDate } from '../../../shared/lib/health-range';

type SleepStageKey = 'deep' | 'light' | 'rem' | 'awake';

interface SleepStage {
  key: SleepStageKey;
  label: string;
  /** Astryx Badge variant with the same colour as the bar. */
  badge: 'blue' | 'cyan' | 'purple' | 'orange';
  /** Astryx token resolved at runtime by `resolveColour`. */
  token: string;
}

/** Stages from the bottom of a bar to the top. */
export const SLEEP_STAGES: readonly SleepStage[] = [
  { key: 'deep', label: 'Deep', badge: 'blue', token: '--color-data-categorical-blue' },
  { key: 'light', label: 'Light', badge: 'cyan', token: '--color-data-categorical-cyan' },
  { key: 'rem', label: 'REM', badge: 'purple', token: '--color-data-categorical-purple' },
  { key: 'awake', label: 'Awake', badge: 'orange', token: '--color-data-categorical-orange' },
];

export const SLEEP_AXIS_TOKENS = {
  axis: '--color-text-secondary',
  grid: '--color-border',
} as const;

export interface SleepChartColours {
  stages: Record<SleepStageKey, string>;
  axis: string;
  grid: string;
}

export interface SleepChartModel {
  granularity: HealthGranularity;
  /** The stages drawn: REM is left out when no bucket has it (older watches). */
  stages: readonly SleepStage[];
  indices: number[];
  labels: string[];
  dates: string[];
  /** False for a bucket with no night: it draws no bar. */
  hasNight: boolean[];
  /** Hours per bucket; `null` for a bucket with no night. */
  hours: Record<SleepStageKey, (number | null)[]>;
}

const SECONDS: Record<SleepStageKey, (p: SleepPoint) => number | null> = {
  deep: (p) => p.deepS,
  light: (p) => p.lightS,
  rem: (p) => p.remS,
  awake: (p) => p.awakeS,
};

const Y_STEP = 2;
const Y_FLOOR = 10;
const MAX_TICKS = 10;

/** The chart model, or `null` when no bucket in the range has a night. */
export function buildSleepModel(summary: SleepSummary): SleepChartModel | null {
  const { points } = summary;
  if (!points.some((p) => p.nights > 0)) return null;
  const toHours = (key: SleepStageKey) =>
    points.map((p) => {
      const seconds = p.nights > 0 ? SECONDS[key](p) : null;
      return seconds === null ? null : seconds / 3600;
    });
  const hours = {
    deep: toHours('deep'),
    light: toHours('light'),
    rem: toHours('rem'),
    awake: toHours('awake'),
  };
  const hasRem = hours.rem.some((h) => h !== null);
  return {
    granularity: summary.granularity,
    stages: SLEEP_STAGES.filter((s) => hasRem || s.key !== 'rem'),
    indices: points.map((_, i) => i),
    labels: points.map((p) => p.label),
    dates: points.map((p) => p.date),
    hasNight: points.map((p) => p.nights > 0),
    hours,
  };
}

/** Running totals per stage, bottom up; `null` where the bucket has no night. */
function stacks(model: SleepChartModel): (number | null)[][] {
  let running = model.indices.map(() => 0);
  return model.stages.map((stage) => {
    running = running.map((sum, i) => sum + (model.hours[stage.key][i] ?? 0));
    return running.map((sum, i) => (model.hasNight[i] ? sum : null));
  });
}

/** uPlot columns: x, then the stacks from the top down so shorter bars draw over taller. */
export function stackedData(model: SleepChartModel): uPlot.AlignedData {
  return [model.indices, ...stacks(model).reverse()];
}

/** Hour axis top: the tallest bar rounded up to 2 hours, at least 10. */
export function yAxisMax(model: SleepChartModel): number {
  const nightly = model.indices.map((i) =>
    model.stages.reduce((sum, stage) => sum + (model.hours[stage.key][i] ?? 0), 0),
  );
  const peak = Math.max(Y_FLOOR, ...nightly);
  return Math.ceil(peak / Y_STEP) * Y_STEP;
}

/** Bucket ticks: all of them up to 10, otherwise about 8 evenly spaced. */
export function xSplits(model: SleepChartModel): number[] {
  if (model.indices.length <= MAX_TICKS) return model.indices;
  const stride = Math.ceil(model.indices.length / 8);
  return model.indices.filter((i) => i % stride === 0);
}

interface SleepChartOptionsInput {
  model: SleepChartModel;
  colours: SleepChartColours;
  size: { width: number; height: number };
  onCursor: (index: number | null) => void;
  /** `uPlot.paths.bars`, given by the hook; absent in pure tests. */
  bars?: uPlot.Series.PathBuilder;
}

/** uPlot options: one filled bar series per stage, an hour axis and a hover hook. */
export function chartOptions(input: SleepChartOptionsInput): uPlot.Options {
  const { model, colours, size, onCursor, bars } = input;
  const yMax = yAxisMax(model);
  const ySplits = Array.from({ length: yMax / Y_STEP + 1 }, (_, i) => i * Y_STEP);
  const stageSeries = [...model.stages].reverse().map((stage): uPlot.Series => ({
    label: stage.label,
    fill: colours.stages[stage.key],
    stroke: colours.stages[stage.key],
    width: 0,
    points: { show: false },
    ...(bars === undefined ? {} : { paths: bars }),
  }));
  return {
    width: size.width,
    height: size.height,
    legend: { show: false },
    scales: {
      x: { time: false, range: [-0.5, model.indices.length - 0.5] },
      y: { range: [0, yMax] },
    },
    axes: [
      {
        stroke: colours.axis,
        grid: { show: false },
        ticks: { show: false },
        splits: () => xSplits(model),
        values: (_u, ticks) => ticks.map((i) => model.labels[i] ?? ''),
      },
      {
        stroke: colours.axis,
        size: 44,
        grid: { show: true, stroke: colours.grid, width: 1 },
        ticks: { show: false },
        splits: () => ySplits,
        values: (_u, ticks) => ticks.map((h) => `${String(h)}h`),
      },
    ],
    series: [{}, ...stageSeries],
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

interface SleepReadout {
  period: string;
  values: { label: string; value: string }[];
}

/** The hovered bucket's period and stage durations, or `null` when idle. */
export function hoverReadout(model: SleepChartModel, index: number | null): SleepReadout | null {
  if (index === null) return null;
  const date = model.dates[index];
  if (date === undefined) return null;
  const day = formatCalendarDate(date);
  const periods: Partial<Record<HealthGranularity, string>> = {
    weekly: `Week of ${day}`,
    monthly: model.labels[index] ?? day,
  };
  const period = periods[model.granularity] ?? day;
  const values = model.stages.map((stage) => {
    const hours = model.hours[stage.key][index] ?? null;
    return { label: stage.label, value: formatDuration(hours === null ? null : hours * 3600) };
  });
  return { period, values };
}

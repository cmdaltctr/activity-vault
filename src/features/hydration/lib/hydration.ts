// Numbers, data and uPlot options for the Overview hydration card (task 4.2, ADR-017).
// Imports uPlot types only, so the unit tests run without a canvas.
import type uPlot from 'uplot';

import type { HealthGranularity } from '../../../ipc/bindings/HealthGranularity';
import type { HydrationSummary } from '../../../ipc/bindings/HydrationSummary';
import { DASH, whole } from '../../../shared/lib/units';

/** Astryx token names, resolved to plain colours at runtime by `src/shared/lib/tokens.ts`. */
export const HYDRATION_TOKENS = {
  intake: '--color-data-categorical-blue',
  estimated: '--color-data-categorical-orange',
  measured: '--color-data-categorical-green',
  axis: '--color-text-secondary',
  grid: '--color-border',
} as const;

type ChartColours = Record<keyof typeof HYDRATION_TOKENS, string>;

/** One column per bucket: intake and sweat loss in millilitres, `null` for a gap. */
export interface HydrationChartModel {
  indices: number[];
  labels: string[];
  dates: string[];
  granularity: HealthGranularity;
  intake: (number | null)[];
  estimated: (number | null)[];
  measured: (number | null)[];
  /** Measured sweat loss is rare: its series shows only when some bucket has it. */
  hasMeasured: boolean;
}

interface Tile {
  label: string;
  value: string;
}

interface HoverReadout {
  period: string;
  intake: string;
  estimated: string;
  measured: string;
}

/** Whole millilitres, for example `2,350 ml`; a missing value is a dash. */
export function formatMl(ml: number | null): string {
  return ml === null ? DASH : `${whole.format(ml)} ml`;
}

/** The summary tiles above the chart. */
export function summaryTiles(summary: HydrationSummary): Tile[] {
  return [
    { label: 'Average intake', value: formatMl(summary.avgIntakeMl) },
    { label: 'Average estimated sweat loss', value: formatMl(summary.avgEstimatedSweatLossMl) },
    { label: 'Average measured sweat loss', value: formatMl(summary.avgMeasuredSweatLossMl) },
    { label: 'Days logged', value: whole.format(summary.days) },
  ];
}

/** The chart model, or `null` when no bucket in the range has a value. */
export function buildHydrationModel(summary: HydrationSummary): HydrationChartModel | null {
  const points = summary.points;
  const hasAny = points.some(
    (p) => p.intakeMl !== null || p.estimatedSweatLossMl !== null || p.measuredSweatLossMl !== null,
  );
  if (!hasAny) return null;
  return {
    indices: points.map((_, i) => i),
    labels: points.map((p) => p.label),
    dates: points.map((p) => p.date),
    granularity: summary.granularity,
    intake: points.map((p) => p.intakeMl),
    estimated: points.map((p) => p.estimatedSweatLossMl),
    measured: points.map((p) => p.measuredSweatLossMl),
    hasMeasured: points.some((p) => p.measuredSweatLossMl !== null),
  };
}

/** uPlot's columnar data: index, intake, estimated sweat loss, and measured when present. */
export function chartData(model: HydrationChartModel): uPlot.AlignedData {
  return model.hasMeasured
    ? [model.indices, model.intake, model.estimated, model.measured]
    : [model.indices, model.intake, model.estimated];
}

/** Tick step: 500 ml, or 1,000 ml once the scale passes 4 litres. */
function yStep(peak: number): number {
  return peak > 4000 ? 1000 : 500;
}

/** Top of the y axis: the highest value rounded up to a whole step, at least one step. */
export function yAxisMax(values: readonly (number | null)[]): number {
  let peak = 0;
  for (const value of values) {
    if (value !== null && value > peak) peak = value;
  }
  const step = yStep(peak);
  return Math.max(step, Math.ceil(peak / step) * step);
}

function xSplits(model: HydrationChartModel): number[] {
  if (model.indices.length <= 10) return model.indices;
  const stride = Math.ceil(model.indices.length / 8);
  return model.indices.filter((i) => i % stride === 0);
}

function line(label: string, colour: string, size: number): uPlot.Series {
  return {
    label,
    stroke: colour,
    width: 2,
    spanGaps: false,
    points: { show: true, size, fill: colour, stroke: colour },
    value: (_u, raw: number | null) => formatMl(raw),
  };
}

interface ChartOptionsInput {
  model: HydrationChartModel;
  colours: ChartColours;
  size: { width: number; height: number };
  onCursor: (index: number | null) => void;
}

/** uPlot options in Astryx colours, with a hover hook for the readout. */
export function chartOptions({ model, colours, size, onCursor }: ChartOptionsInput): uPlot.Options {
  const plotted = model.hasMeasured
    ? [...model.intake, ...model.estimated, ...model.measured]
    : [...model.intake, ...model.estimated];
  const yMax = yAxisMax(plotted);
  const step = yStep(yMax);
  const ySplits: number[] = [];
  for (let ml = 0; ml <= yMax; ml += step) ySplits.push(ml);
  const pointSize = model.granularity === 'daily' ? 6 : 5;
  const series: uPlot.Series[] = [
    { label: 'Date' },
    line('Intake', colours.intake, pointSize),
    line('Estimated sweat loss', colours.estimated, pointSize),
  ];
  if (model.hasMeasured) series.push(line('Measured sweat loss', colours.measured, pointSize));
  const splits = xSplits(model);
  return {
    width: size.width,
    height: size.height,
    legend: { show: false },
    scales: {
      x: { time: false, range: [-0.4, model.indices.length - 1 + 0.4] },
      y: { range: [0, yMax] },
    },
    axes: [
      {
        stroke: colours.axis,
        grid: { show: false },
        ticks: { show: false },
        splits: () => splits,
        values: (_u, ticks) => ticks.map((i) => model.labels[i] ?? ''),
      },
      {
        stroke: colours.axis,
        size: 56,
        grid: { show: true, stroke: colours.grid, width: 1 },
        ticks: { show: false },
        splits: () => ySplits,
        values: (_u, ticks) => ticks.map((ml) => whole.format(ml)),
      },
    ],
    series,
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

/** The hovered bucket for the readout above the chart, or `null` when idle. */
export function hoverReadout(
  model: HydrationChartModel,
  index: number | null,
): HoverReadout | null {
  if (index === null) return null;
  const label = model.labels[index];
  if (label === undefined) return null;
  return {
    period: model.granularity === 'weekly' ? `Week of ${label}` : label,
    intake: formatMl(model.intake[index] ?? null),
    estimated: formatMl(model.estimated[index] ?? null),
    measured: formatMl(model.measured[index] ?? null),
  };
}

// Pure chart data, uPlot options, axis formatting and KPI summaries for the Steps page.
// Imports uPlot types only so unit tests run without `matchMedia` side effects.
import type uPlot from 'uplot';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { StepsBucket } from '../../../ipc/bindings/StepsBucket';
import type { StepsGrouping } from '../../../ipc/bindings/StepsGrouping';
import type { StepsSummary } from '../../../ipc/bindings/StepsSummary';
import { monthShort } from '../../../shared/lib/dates';

/** Plain colours read from Astryx tokens for the current light or dark mode. */
export interface StepsChartColours {
  bar: string;
  axis: string;
  grid: string;
}

/** One KPI card shown in the bottom summary grid. */
interface StepsMetric {
  label: string;
  value: string;
}

const wholeNumber = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const twoDecimals = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const Y_INCRS = [
  1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1_000, 2_000, 2_500, 5_000, 10_000, 20_000, 25_000,
  50_000, 100_000, 200_000, 250_000, 500_000, 1_000_000,
];

/** Formats an integer step count with thousand separators (e.g. `"483,951"`). */
export function formatStepsCount(steps: number): string {
  return wholeNumber.format(Math.round(steps));
}

/** Formats metres as kilometres with two decimal places (e.g. `"371.16 km"`). */
export function formatStepsDistance(metres: number): string {
  return `${twoDecimals.format(metres / 1000)} km`;
}

/** Hover readout text for a single chart bucket. */
export function formatBucketHover(bucket: StepsBucket): string {
  const unit = Math.round(bucket.steps) === 1 ? 'step' : 'steps';
  return `${bucket.label} · ${formatStepsCount(bucket.steps)} ${unit} · ${formatStepsDistance(bucket.distanceM)}`;
}

/** Chart subtitle above the bars for the active range and grouping. */
export function chartSubtitle(range: HealthRange, grouping: StepsGrouping): string {
  if (range === 'day1') return 'Hourly Totals';
  if (grouping === 'monthly') return 'Monthly Totals';
  if (grouping === 'weekly') return 'Weekly Totals';
  return 'Daily Totals';
}

/** The four bottom KPI cards matching the Steps overview layout. */
export function summaryMetrics(summary: StepsSummary): StepsMetric[] {
  return [
    { label: 'Total Steps', value: formatStepsCount(summary.totalSteps) },
    { label: 'Total Distance', value: formatStepsDistance(summary.totalDistanceM) },
    { label: 'Avg Daily', value: formatStepsCount(summary.avgDaily) },
    { label: 'Avg Weekly', value: formatStepsCount(summary.avgWeekly) },
  ];
}

/** uPlot aligned data: 0-based bucket indices and step counts. */
export function chartData(buckets: readonly StepsBucket[]): uPlot.AlignedData {
  const indices = buckets.map((_, i) => i);
  const values = buckets.map((bucket) => bucket.steps);
  return [indices, values];
}

function stridedSplits(count: number, stride: number, includeLast: boolean): number[] {
  const splits: number[] = [];
  for (let i = 0; i < count; i += stride) splits.push(i);
  const last = count - 1;
  if (includeLast && splits.at(-1) !== last) splits.push(last);
  return splits;
}

function weeklyMonthSplits(buckets: readonly StepsBucket[]): number[] {
  const splits: number[] = [];
  let previousYm = '';
  for (let i = 0; i < buckets.length; i++) {
    const ym = buckets[i]?.date.slice(0, 7) ?? '';
    if (ym === previousYm) continue;
    // Avoid crowding index 0 when the next month begins within 2 bars.
    if (splits.length === 1 && splits[0] === 0 && i <= 2) {
      splits[0] = i;
    } else {
      splits.push(i);
    }
    previousYm = ym;
  }
  return splits;
}

/** Picks clean, non-overlapping X-axis tick indices for the active range and grouping. */
export function xAxisSplits(
  buckets: readonly StepsBucket[],
  range: HealthRange,
  grouping: StepsGrouping,
): number[] {
  const count = buckets.length;
  if (count === 0) return [];
  if (count === 1) return [0];
  if (range === 'day1' || buckets[0]?.hourOfDay !== null) return stridedSplits(count, 4, false);
  if (grouping === 'monthly') {
    const stride = count <= 12 ? 1 : Math.max(1, Math.ceil(count / 10));
    return stridedSplits(count, stride, false);
  }
  if (grouping === 'weekly') return weeklyMonthSplits(buckets);
  if (range === 'weeks4') return stridedSplits(count, 7, true);
  if (count <= 7) return stridedSplits(count, 1, false);
  const stride = Math.max(1, Math.ceil(count / 7));
  return stridedSplits(count, stride, true);
}

/** Short X-axis label for a tick bucket. */
export function xAxisLabel(
  bucket: StepsBucket | undefined,
  range: HealthRange,
  grouping: StepsGrouping,
): string {
  if (bucket === undefined) return '';
  if (range === 'all' || range === 'custom') {
    return bucket.label;
  }
  if (range === 'year1') {
    const monthNum = Number(bucket.date.slice(5, 7));
    if (monthNum >= 1 && monthNum <= 12) {
      return monthShort(monthNum);
    }
    return grouping === 'monthly' ? (bucket.label.split(' ')[0] ?? bucket.label) : bucket.label;
  }
  return bucket.label;
}

function axisStyle(colours: StepsChartColours): uPlot.Axis {
  return {
    stroke: colours.axis,
    grid: { stroke: colours.grid, width: 1 },
    ticks: { stroke: colours.grid, width: 1 },
  };
}

const MAX_Y_TICKS = 6;

/** Picks a clean Y-axis upper bound (`>= max`) and matching ticks so bars never exceed the top line. */
export function yAxisTicks(max: number): { max: number; splits: number[] } {
  if (max <= 0) return { max: 4, splits: [0, 1, 2, 3, 4] };
  let step = Y_INCRS.find((inc) => Math.ceil(max / inc) <= MAX_Y_TICKS);
  if (step === undefined) {
    const magnitude = 10 ** Math.floor(Math.log10(max / MAX_Y_TICKS));
    step = Math.ceil(max / (MAX_Y_TICKS * magnitude)) * magnitude;
  }
  const top = Math.ceil(max / step) * step;
  const splits: number[] = [];
  for (let v = 0; v <= top; v += step) splits.push(v);
  return { max: top, splits };
}

/** Builds uPlot options for the Steps bar chart. */
export function chartOptions(
  buckets: readonly StepsBucket[],
  range: HealthRange,
  grouping: StepsGrouping,
  colours: StepsChartColours,
  size: { width: number; height: number },
  bars: uPlot.Series.PathBuilder,
  onHover?: (index: number | null) => void,
): uPlot.Options {
  const splits = xAxisSplits(buckets, range, grouping);
  const maxIndex = Math.max(buckets.length - 1, 0);
  const maxSteps = buckets.reduce((highest, bucket) => Math.max(highest, bucket.steps), 0);
  const yTicks = yAxisTicks(maxSteps);

  return {
    width: size.width,
    height: size.height,
    legend: { show: false },
    scales: {
      x: { time: false, range: [-0.5, maxIndex + 0.5] },
      y: { range: (_u, _min, max) => [0, yAxisTicks(max).max] },
    },
    axes: [
      {
        ...axisStyle(colours),
        splits: () => splits,
        values: (_u, tickSplits) =>
          tickSplits.map((idx) => xAxisLabel(buckets[Math.round(idx)], range, grouping)),
      },
      {
        ...axisStyle(colours),
        size: 72,
        splits: () => yTicks.splits,
        values: (_u, tickSplits) => tickSplits.map((value) => formatStepsCount(value)),
      },
    ],
    series: [
      {
        label: 'Period',
        value: (_u, _raw, _seriesIdx, idx) => (idx === null ? '' : (buckets[idx]?.label ?? '')),
      },
      {
        label: 'Total Steps',
        fill: colours.bar,
        stroke: colours.bar,
        width: 0,
        paths: bars,
        points: { show: false },
        value: (_u, _raw, _seriesIdx, idx) => {
          if (idx === null) return '';
          const bucket = buckets[idx];
          return bucket === undefined ? '' : formatBucketHover(bucket);
        },
      },
    ],
    hooks:
      onHover === undefined
        ? {}
        : {
            setCursor: [
              (u) => {
                const idx = u.cursor.idx;
                onHover(idx === undefined || idx === null ? null : idx);
              },
            ],
          },
    cursor: {
      drag: { x: false, y: false },
      points: { show: false },
      bind: { click: () => null },
    },
  };
}

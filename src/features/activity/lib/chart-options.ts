// uPlot options for one activity chart (design D9). Colours come in as plain values read
// from Astryx tokens, so the caller rebuilds the options when the appearance changes.
import type uPlot from 'uplot';

import { formatClock } from '../../../shared/lib/units';
import type { Axis, ChartKind } from './chart-data';
import { formatAxisValue, formatChartValue } from './chart-format';

/** Token names for the chart colours; `tokens.ts` resolves them for the canvas. */
export const CHART_TOKENS = {
  axis: '--color-text-secondary',
  grid: '--color-border',
  heartRate: '--color-data-categorical-red',
  elevation: '--color-data-categorical-teal',
} as const;

/** Plain colours for one chart. */
export interface ChartColours {
  line: string;
  axis: string;
  grid: string;
}

interface ChartOptionsInput {
  kind: ChartKind;
  axis: Axis;
  colours: ChartColours;
  /** The same key for every chart on the page, so their cursors move together. */
  syncKey: string;
  width: number;
  height: number;
  /** Called with the sample index under the cursor, or `null` when it leaves the chart. */
  onCursor: (index: number | null) => void;
}

const LABELS: Record<ChartKind, string> = {
  heartRate: 'Heart rate',
  elevation: 'Elevation',
  speed: 'Speed',
  pace: 'Pace',
};

function axisStyle(colours: ChartColours): uPlot.Axis {
  return { stroke: colours.axis, grid: { stroke: colours.grid }, ticks: { stroke: colours.grid } };
}

/** The options for one chart: x is distance or time, y is the chart's data type. */
export function chartOptions(input: ChartOptionsInput): uPlot.Options {
  const { kind, axis, colours } = input;
  return {
    width: input.width,
    height: input.height,
    scales: { x: { time: false } },
    // Only x is shared: a y line on the other charts would mark a meaningless value. No
    // drag zoom: every chart must keep the same x range for the shared cursor.
    cursor: {
      sync: { key: input.syncKey, scales: ['x', null] },
      drag: { x: false, y: false, setScale: false },
    },
    series: [
      {
        label: axis === 'time' ? 'Time' : 'Distance',
        value: (_u, raw: number | null) => (raw === null ? '' : formatAxisValue(axis, raw)),
      },
      {
        label: LABELS[kind],
        stroke: colours.line,
        width: 2,
        // A gap stays a gap: pace below 0.5 m/s and samples without a value.
        spanGaps: false,
        value: (_u, raw: number | null) => formatChartValue(kind, raw),
      },
    ],
    axes: [
      {
        ...axisStyle(colours),
        values: (_u, splits) => splits.map((v) => formatAxisValue(axis, v)),
      },
      kind === 'pace'
        ? { ...axisStyle(colours), values: (_u, splits) => splits.map(formatClock) }
        : axisStyle(colours),
    ],
    hooks: {
      setCursor: [
        (u) => {
          input.onCursor(u.cursor.idx ?? null);
        },
      ],
    },
  };
}

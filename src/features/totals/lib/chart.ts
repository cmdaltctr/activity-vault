// Data and options for the stacked monthly distance chart (spec activity-totals, "Monthly
// chart"). uPlot has no stacking of its own, so each sport's series holds the running sum
// of the sports before it, and a band per pair of sports makes each bar start on top of
// the bar below. Hover shows each sport's own distance, kept apart in `metres`.
//
// This file only imports uPlot types: the uPlot module reads `matchMedia` when it loads,
// so the bar path builder is passed in by the component.
import type uPlot from 'uplot';

import type { SportMonthlyDistance } from '../../../ipc/bindings/SportMonthlyDistance';
import { monthShort } from '../../../shared/lib/dates';
import { sportName } from '../../../shared/lib/sports';
import { formatDistance } from '../../../shared/lib/units';

/** The sports drawn in the chart and their values, in the same order. */
export interface MonthlyStack {
  /** Sport keys with some distance in the year, bottom of the stack first. */
  sports: string[];
  /** Each sport's own metres per month, January first. */
  metres: number[][];
  /** Each sport's bar top per month in km: its distance plus all sports below it. */
  stackedKm: number[][];
}

/** Plain colours read from Astryx tokens for the current light or dark mode. */
export interface ChartColours {
  /** One colour per entry of `MonthlyStack.sports`. */
  sports: string[];
  axis: string;
  grid: string;
}

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const Y_STEPS_KM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];

/** Picks clean km Y-axis ticks whose ceiling is always at or above `maxKm`. */
export function yAxisTicks(maxKm: number): { top: number; splits: number[] } {
  if (!Number.isFinite(maxKm) || maxKm <= 0) return { top: 1, splits: [0, 1] };
  let step = Y_STEPS_KM.find((inc) => Math.ceil(maxKm / inc) <= 6);
  if (step === undefined) {
    const raw = maxKm / 6;
    const mag = 10 ** Math.floor(Math.log10(raw));
    step = Math.ceil(raw / mag) * mag;
  }
  const top = Math.ceil(maxKm / step) * step;
  const splits: number[] = [];
  for (let v = 0; v <= top; v += step) splits.push(v);
  return { top, splits };
}

/** Drops sports without distance (yoga, strength) and stacks the rest in km. */
export function stackMonthly(rows: SportMonthlyDistance[]): MonthlyStack {
  const drawn = rows.filter((row) => row.distance.some((metres) => metres > 0));
  const running = MONTHS.map(() => 0);
  const stackedKm = drawn.map((row) =>
    running.map((below, i) => {
      running[i] = below + (row.distance[i] ?? 0) / 1000;
      return running[i];
    }),
  );
  return {
    sports: drawn.map((row) => row.sport),
    metres: drawn.map((row) => row.distance),
    stackedKm,
  };
}

/**
 * How many months the idle "Avg / month" divides a year's total by: the months so far
 * (through the current one) for the current year, all 12 for a past year. `today` is the
 * local year and month (1 to 12), passed in so this stays pure.
 */
export function monthsToAverage(year: number, today: { year: number; month: number }): number {
  return year === today.year ? today.month : 12;
}

/** uPlot data: the months 1 to 12, then the stacked km of each sport. */
export function chartData(stack: MonthlyStack): uPlot.AlignedData {
  return [MONTHS, ...stack.stackedKm];
}

/** Bands that make sport `i + 1` start on top of sport `i` (uPlot series are 1-based). */
function stackBands(count: number): uPlot.Band[] {
  return Array.from({ length: Math.max(count - 1, 0) }, (_, i) => ({ series: [i + 2, i + 1] }));
}

function sportSeries(
  stack: MonthlyStack,
  colours: ChartColours,
  bars: uPlot.Series.PathBuilder,
  averageMonths: number,
): uPlot.Series[] {
  return stack.sports.map((key, i) => {
    const colour = colours.sports[i] ?? '';
    const monthValues = stack.metres[i] ?? [];
    const totalMetres = monthValues.reduce((sum, metres) => sum + metres, 0);
    const avgMetres = averageMonths > 0 ? totalMetres / averageMonths : null;
    return {
      label: sportName(key),
      fill: colour,
      stroke: colour,
      width: 0,
      paths: bars,
      points: { show: false },
      value: (_u, _stacked, _seriesIdx, idx) =>
        idx === null ? formatDistance(avgMetres) : formatDistance(stack.metres[i]?.[idx] ?? null),
    };
  });
}

function axis(colours: ChartColours): uPlot.Axis {
  return {
    stroke: colours.axis,
    grid: { stroke: colours.grid, width: 1 },
    ticks: { stroke: colours.grid, width: 1 },
  };
}

/**
 * uPlot options for the chart at `size`, drawn with `colours` and the `bars` path builder.
 * With no month under the cursor each sport shows its total over `averageMonths` (from
 * `monthsToAverage`).
 */
export function chartOptions(
  stack: MonthlyStack,
  colours: ChartColours,
  size: { width: number; height: number },
  bars: uPlot.Series.PathBuilder,
  averageMonths: number,
): uPlot.Options {
  return {
    width: size.width,
    height: size.height,
    scales: {
      x: { time: false, range: [0.5, 12.5] },
      y: { range: (_u, _min, max) => [0, yAxisTicks(max).top] },
    },
    axes: [
      { ...axis(colours), splits: () => MONTHS, values: (_u, splits) => splits.map(monthShort) },
      {
        ...axis(colours),
        size: 68,
        splits: (_u, _axisIdx, _min, max) => yAxisTicks(max).splits,
        values: (_u, splits) => splits.map((km) => `${String(km)} km`),
      },
    ],
    series: [
      {
        label: 'Month',
        value: (_u, _month, _seriesIdx, idx) =>
          idx === null ? 'Avg / month' : monthShort(idx + 1),
      },
      ...sportSeries(stack, colours, bars, averageMonths),
    ],
    bands: stackBands(stack.sports.length),
    // Hover only: no drag zoom, and no legend clicks, which would hide a sport and leave
    // a gap in the stack.
    cursor: { drag: { x: false, y: false }, points: { show: false }, bind: { click: () => null } },
  };
}

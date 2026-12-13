// Mounts the stacked monthly distance chart with uPlot (spec activity-totals, "Monthly
// chart"). The chart is drawn again when the data or the macOS appearance changes, so its
// colours always match light or dark mode (spec appearance, "Follow macOS appearance").
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';

import { resolveColour, sportColour } from '../../../shared/lib/tokens';
import { useAppearance } from '../../../shared/lib/use-appearance';
import { chartData, chartOptions, monthsToAverage, type MonthlyStack } from '../lib/chart';

/** Chart height in CSS pixels; the width follows the mount element. */
const HEIGHT = 260;

/** The Mac's local year and month (1 to 12), the same "today" the period stepper uses. */
function localToday(): { year: number; month: number } {
  const date = new Date();
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

/**
 * Returns the ref for the mount element for the chart of `year`. Nothing is drawn for a
 * stack without sports.
 */
export function useMonthlyChart(stack: MonthlyStack, year: number) {
  const appearance = useAppearance();
  const mount = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = mount.current;
    const makeBars = uPlot.paths.bars;
    if (element === null || makeBars === undefined || stack.sports.length === 0) return;
    // Colours are read now, after React has applied the new appearance.
    const colours = {
      sports: stack.sports.map(sportColour),
      axis: resolveColour('--color-text-secondary'),
      grid: resolveColour('--color-border'),
    };
    const size = () => ({ width: element.clientWidth, height: HEIGHT });
    const bars = makeBars({ size: [0.6, 48] });
    const months = monthsToAverage(year, localToday());
    const options = chartOptions(stack, colours, size(), bars, months);
    const chart = new uPlot(options, chartData(stack), element);
    const observer = new ResizeObserver(() => {
      chart.setSize(size());
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.destroy();
    };
  }, [stack, year, appearance]);

  return mount;
}

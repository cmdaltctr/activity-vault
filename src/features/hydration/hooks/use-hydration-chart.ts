// Mounts the hydration uPlot chart and draws it again when the data or the light/dark
// appearance changes, so canvas colours follow the Astryx tokens.
import { resolveColour } from '../../../shared/lib/tokens';
import { type UplotChartBuilder, useUplotChart } from '../../../shared/lib/use-uplot-chart';
import {
  chartData,
  chartOptions,
  HYDRATION_TOKENS,
  type HydrationChartModel,
} from '../lib/hydration';

/** Chart height in CSS pixels; the width follows the Astryx parent. */
const CHART_HEIGHT = 220;

const buildHydrationChart: UplotChartBuilder<HydrationChartModel> = (model, size, onCursor) => {
  // Read the tokens now, after React has applied any appearance change.
  const colours = {
    intake: resolveColour(HYDRATION_TOKENS.intake),
    estimated: resolveColour(HYDRATION_TOKENS.estimated),
    measured: resolveColour(HYDRATION_TOKENS.measured),
    axis: resolveColour(HYDRATION_TOKENS.axis),
    grid: resolveColour(HYDRATION_TOKENS.grid),
  };
  return { options: chartOptions({ model, colours, size, onCursor }), data: chartData(model) };
};

/** Returns a ref for the plain uPlot mount element. */
export function useHydrationChart(
  model: HydrationChartModel,
  onCursor: (index: number | null) => void,
) {
  return useUplotChart(model, buildHydrationChart, CHART_HEIGHT, onCursor);
}

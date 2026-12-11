// Mounts one uPlot trend chart and redraws it when its data or the light/dark appearance
// changes, so canvas colours follow the Astryx tokens.
import { type UplotChartBuilder, useUplotChart } from '../../../shared/lib/use-uplot-chart';

/** Chart canvas height in CSS pixels; the width follows the Astryx container. */
const CHART_HEIGHT = 240;

/** Returns a ref for the plain uPlot mount element. `build` must be a stable function. */
export function useTrendChart<M>(
  model: M,
  build: UplotChartBuilder<M>,
  onCursor: (index: number | null) => void,
) {
  return useUplotChart(model, build, CHART_HEIGHT, onCursor);
}

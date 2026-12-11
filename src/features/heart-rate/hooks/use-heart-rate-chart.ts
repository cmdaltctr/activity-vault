// Mounts the Heart Rate uPlot chart and redraws it whenever the data model or
// macOS light/dark appearance changes so canvas colours stay aligned with Astryx tokens.
import { useCallback } from 'react';
import uPlot from 'uplot';

import { resolveColour } from '../../../shared/lib/tokens';
import { type UplotChartBuilder, useUplotChart } from '../../../shared/lib/use-uplot-chart';
import { ABNORMAL_TOKEN, abnormalMarkerHook } from '../lib/abnormal';
import { chartData, chartOptions, HEART_RATE_TOKENS, type HeartRateChartModel } from '../lib/chart';

/** Chart canvas height in CSS pixels; width follows the Astryx container. */
const CHART_HEIGHT = 260;

/**
 * Returns a ref for the plain uPlot mount element. `markers` are the x values of abnormal
 * heart-rate alerts; pass a stable array so the chart is not rebuilt on every render.
 */
export function useHeartRateChart(
  model: HeartRateChartModel,
  markers: readonly number[],
  onCursor: (index: number | null) => void,
) {
  const build = useCallback<UplotChartBuilder<HeartRateChartModel>>(
    (m, size, cursor) => {
      // Resolve Astryx tokens now, after React has applied any theme appearance change.
      const colours = {
        resting: resolveColour(HEART_RATE_TOKENS.resting),
        high: resolveColour(HEART_RATE_TOKENS.high),
        axis: resolveColour(HEART_RATE_TOKENS.axis),
        grid: resolveColour(HEART_RATE_TOKENS.grid),
      };
      const options = chartOptions({ model: m, colours, size, onCursor: cursor });
      if (markers.length > 0) {
        const draw = abnormalMarkerHook(markers, resolveColour(ABNORMAL_TOKEN), uPlot.pxRatio);
        options.hooks = { ...options.hooks, draw: [draw] };
      }
      return { options, data: chartData(m) };
    },
    [markers],
  );
  return useUplotChart(model, build, CHART_HEIGHT, onCursor);
}

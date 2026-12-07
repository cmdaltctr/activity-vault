// Mounts the Heart Rate uPlot chart and redraws it whenever the data model or
// macOS light/dark appearance changes so canvas colours stay aligned with Astryx tokens.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';

import { resolveColour } from '../../../shared/lib/tokens';
import { useAppearance } from '../../../shared/lib/use-appearance';
import { chartData, chartOptions, HEART_RATE_TOKENS, type HeartRateChartModel } from '../lib/chart';

/** Chart canvas height in CSS pixels; width follows the Astryx container. */
const CHART_HEIGHT = 260;

/** Returns a ref for the plain uPlot mount element. */
export function useHeartRateChart(
  model: HeartRateChartModel,
  onCursor: (index: number | null) => void,
) {
  const appearance = useAppearance();
  const mount = useRef<HTMLDivElement>(null);
  const cursorCallback = useRef(onCursor);
  useEffect(() => {
    cursorCallback.current = onCursor;
  }, [onCursor]);

  useEffect(() => {
    const element = mount.current;
    if (element === null) return;
    // Resolve Astryx tokens now, after React has applied any theme appearance change.
    const colours = {
      resting: resolveColour(HEART_RATE_TOKENS.resting),
      high: resolveColour(HEART_RATE_TOKENS.high),
      axis: resolveColour(HEART_RATE_TOKENS.axis),
      grid: resolveColour(HEART_RATE_TOKENS.grid),
    };
    const size = () => ({ width: element.clientWidth, height: CHART_HEIGHT });
    const chart = new uPlot(
      chartOptions({
        model,
        colours,
        size: size(),
        onCursor: (index) => {
          cursorCallback.current(index);
        },
      }),
      chartData(model),
      element,
    );
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== chart.width) {
        chart.setSize(size());
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.destroy();
    };
  }, [model, appearance]);

  return mount;
}

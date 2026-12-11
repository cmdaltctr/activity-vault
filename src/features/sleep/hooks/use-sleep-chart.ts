// Mounts the stacked sleep-stage uPlot chart. Colours are read from Astryx tokens on every
// build, and the chart is rebuilt when the model or the light/dark appearance changes.
import uPlot from 'uplot';

import { resolveColour } from '../../../shared/lib/tokens';
import { type UplotChartBuilder, useUplotChart } from '../../../shared/lib/use-uplot-chart';
import {
  chartOptions,
  SLEEP_AXIS_TOKENS,
  SLEEP_STAGES,
  type SleepChartColours,
  type SleepChartModel,
  stackedData,
} from '../lib/chart';

const HEIGHT = 260;

function readColours(): SleepChartColours {
  const stages = Object.fromEntries(
    SLEEP_STAGES.map((stage) => [stage.key, resolveColour(stage.token)]),
  ) as SleepChartColours['stages'];
  return {
    stages,
    axis: resolveColour(SLEEP_AXIS_TOKENS.axis),
    grid: resolveColour(SLEEP_AXIS_TOKENS.grid),
  };
}

const buildSleepChart: UplotChartBuilder<SleepChartModel> = (model, size, onCursor) => ({
  options: chartOptions({
    model,
    colours: readColours(),
    size,
    onCursor,
    ...(uPlot.paths.bars === undefined ? {} : { bars: uPlot.paths.bars({ size: [0.7, 40] }) }),
  }),
  data: stackedData(model),
});

/** A ref for the plain uPlot mount element; `onCursor` gets the hovered bucket. */
export function useSleepChart(model: SleepChartModel, onCursor: (index: number | null) => void) {
  return useUplotChart(model, buildSleepChart, HEIGHT, onCursor);
}

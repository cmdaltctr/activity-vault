// Mounts the Steps vertical bar chart with uPlot. Re-draws when the buckets, active
// range/grouping or macOS light/dark appearance changes so bar and axis colours match.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { StepsBucket } from '../../../ipc/bindings/StepsBucket';
import type { StepsGrouping } from '../../../ipc/bindings/StepsGrouping';
import { colourVar } from '../../../shared/lib/sports';
import { resolveColour } from '../../../shared/lib/tokens';
import { useAppearance } from '../../../shared/lib/use-appearance';
import { chartData, chartOptions, type StepsChartColours } from '../lib/chart';

/** Chart height in CSS pixels; width follows the Astryx parent container. */
const HEIGHT = 260;

function readChartColours(): StepsChartColours {
  return {
    bar: resolveColour(colourVar('blue')),
    axis: resolveColour('--color-text-secondary'),
    grid: resolveColour('--color-border'),
  };
}

/**
 * Returns the ref for the uPlot mount container. Nothing is drawn when `buckets` is empty.
 */
export function useStepsChart(
  buckets: readonly StepsBucket[],
  range: HealthRange,
  grouping: StepsGrouping,
  onHover: (index: number | null) => void,
) {
  const appearance = useAppearance();
  const mount = useRef<HTMLDivElement>(null);
  const onHoverRef = useRef(onHover);

  useEffect(() => {
    onHoverRef.current = onHover;
  }, [onHover]);

  useEffect(() => {
    const host = mount.current;
    const makeBars = uPlot.paths.bars;
    if (host === null || makeBars === undefined || buckets.length === 0) return;

    const plot = new uPlot(
      chartOptions(
        buckets,
        range,
        grouping,
        readChartColours(),
        { width: host.clientWidth, height: HEIGHT },
        makeBars({ size: [0.65, 48] }),
        (idx) => {
          onHoverRef.current(idx);
        },
      ),
      chartData(buckets),
      host,
    );

    const resizeObserver = new ResizeObserver(() => {
      if (host.clientWidth !== plot.width) {
        plot.setSize({ width: host.clientWidth, height: HEIGHT });
      }
    });
    resizeObserver.observe(host);

    return () => {
      resizeObserver.disconnect();
      plot.destroy();
    };
  }, [buckets, range, grouping, appearance]);

  return mount;
}

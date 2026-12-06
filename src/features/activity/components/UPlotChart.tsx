// One uPlot chart (task 8.4, design D9). A thin mount: the options are built in
// lib/chart-options.ts. jsdom has no canvas, so this is checked by hand in the real app.
import 'uplot/dist/uPlot.min.css';
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';

interface UPlotChartProps {
  /** `[x, y]`, built once per axis or series change. */
  data: uPlot.AlignedData;
  /** Builds the options for the chart width; called on each mount. */
  makeOptions: (width: number) => uPlot.Options;
}

export function UPlotChart({ data, makeOptions }: UPlotChartProps) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const chart = new uPlot(makeOptions(element.clientWidth), data, element);
    // Follow the width of the Astryx parent; the height is fixed in the options.
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== chart.width) {
        chart.setSize({ width: element.clientWidth, height: chart.height });
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.destroy();
    };
  }, [data, makeOptions]);

  // The one plain element allowed here (AGENTS.md section 10): sized by its Astryx parent.
  return <div ref={container} style={{ width: '100%' }} />;
}

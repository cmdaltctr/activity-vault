// Mounts one uPlot chart on a plain element sized by its Astryx parent (AGENTS.md section 10).
// The chart is rebuilt when the model, the builder or the light/dark appearance changes, so a
// builder that reads colours with `resolveColour` always sees the current theme. The width
// follows the parent through a ResizeObserver; the height is fixed.
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';

import { useAppearance } from './use-appearance';

/** The chart's size in CSS pixels. */
interface ChartSize {
  width: number;
  height: number;
}

/** Builds a chart's options and data; read token colours inside, not before. */
export type UplotChartBuilder<M> = (
  model: M,
  size: ChartSize,
  onCursor: (index: number | null) => void,
) => { options: uPlot.Options; data: uPlot.AlignedData };

/**
 * Returns a ref for the uPlot mount element. `build` must be stable (module level or
 * `useCallback`), or the chart is rebuilt on every render. `onCursor` may change freely.
 */
export function useUplotChart<M>(
  model: M,
  build: UplotChartBuilder<M>,
  height: number,
  onCursor: (index: number | null) => void,
) {
  const appearance = useAppearance();
  const mount = useRef<HTMLElement>(null);
  const cursorCallback = useRef(onCursor);
  useEffect(() => {
    cursorCallback.current = onCursor;
  }, [onCursor]);

  useEffect(() => {
    const element = mount.current;
    if (element === null) return;
    const size = (): ChartSize => ({ width: element.clientWidth, height });
    const { options, data } = build(model, size(), (index) => {
      cursorCallback.current(index);
    });
    const chart = new uPlot(options, data, element);
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== chart.width) chart.setSize(size());
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.destroy();
    };
  }, [model, build, height, appearance]);

  return mount;
}

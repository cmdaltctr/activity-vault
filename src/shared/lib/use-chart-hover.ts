// The hovered index of a chart, kept only while the chart shows the same model, so a new
// range or data set never shows a stale readout.
import { useCallback, useState } from 'react';

/** `index` is the hovered sample for `model`, or null; pass `onCursor` to the chart. */
export function useChartHover(model: unknown) {
  const [hovered, setHovered] = useState<{ model: unknown; index: number } | null>(null);
  const onCursor = useCallback(
    (index: number | null) => {
      setHovered(index === null ? null : { model, index });
    },
    [model],
  );
  const index = hovered !== null && hovered.model === model ? hovered.index : null;
  return { index, onCursor };
}

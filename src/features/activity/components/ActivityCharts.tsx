// Heart-rate, elevation and speed or pace charts with a shared cursor (task 8.4, design
// D9). The data rules are in lib/chart-data.ts; this file only composes.
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Series } from '../../../ipc/bindings/Series';
import { resolveColour, sportColour } from '../../../shared/lib/tokens';
import { useAppearance } from '../../../shared/lib/use-appearance';
import {
  type Axis,
  type ChartKind,
  chartAverage,
  chartSeries,
  effectiveAxis,
  hasDistance,
  xValues,
} from '../lib/chart-data';
import { CHART_TOKENS, type ChartColours, chartOptions } from '../lib/chart-options';
import { UPlotChart } from './UPlotChart';

/** Canvas height of each chart, in CSS pixels as uPlot counts them. */
const CHART_HEIGHT = 180;

const TITLES: Record<ChartKind, string> = {
  heartRate: 'Heart rate',
  elevation: 'Elevation',
  speed: 'Speed',
  pace: 'Pace',
};

function chartColours(kind: ChartKind, sportKey: string): ChartColours {
  const line =
    kind === 'heartRate' || kind === 'elevation'
      ? resolveColour(CHART_TOKENS[kind])
      : sportColour(sportKey);
  return { line, axis: resolveColour(CHART_TOKENS.axis), grid: resolveColour(CHART_TOKENS.grid) };
}

interface ActivityChartsProps {
  detail: Pick<ActivityDetail, 'avgHeartRate' | 'avgSpeed'>;
  series: Series;
  sportKey: string;
  /** The same key for every chart of this activity. */
  syncKey: string;
  /** Receives the sample index under the cursor; must keep the same identity. */
  onCursor: (index: number | null) => void;
}

export function ActivityCharts({
  detail,
  series,
  sportKey,
  syncKey,
  onCursor,
}: ActivityChartsProps) {
  const appearance = useAppearance();
  const [choice, setChoice] = useState<Axis>('distance');
  const distanceAvailable = useMemo(() => hasDistance(series), [series]);
  const axis = effectiveAxis(choice, distanceAvailable);

  // Built once per series, axis or sport, so a re-render never rebuilds a chart.
  const plots = useMemo(() => {
    const x = xValues(series, axis);
    const xTotal = x.at(-1) ?? null;
    return chartSeries(series, sportKey).map(({ kind, values }) => ({
      kind,
      data: [x, values] as [number[], (number | null)[]],
      makeOptions: (width: number) =>
        chartOptions({
          kind,
          axis,
          colours: chartColours(kind, sportKey),
          syncKey,
          width,
          height: CHART_HEIGHT,
          xTotal,
          yAverage: chartAverage(kind, values, detail),
          onCursor,
        }),
    }));
  }, [series, detail, axis, sportKey, syncKey, onCursor]);

  if (plots.length === 0) return null;
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={3}>
        <Heading level={2}>Performance</Heading>
        {distanceAvailable && (
          <SegmentedControl
            label="Chart x-axis"
            size="sm"
            value={axis}
            onChange={(value) => {
              setChoice(value === 'time' ? 'time' : 'distance');
            }}
          >
            <SegmentedControlItem value="distance" label="Distance" />
            <SegmentedControlItem value="time" label="Time" />
          </SegmentedControl>
        )}
      </HStack>
      {plots.map((plot) => (
        <Card key={`${plot.kind}-${appearance}`} elevation="low" padding={4}>
          <VStack gap={2}>
            <Text type="label" weight="semibold" color="secondary">
              {TITLES[plot.kind]}
            </Text>
            {/* The appearance in the key remounts the chart, so it reads the new colours. */}
            <UPlotChart data={plot.data} makeOptions={plot.makeOptions} />
          </VStack>
        </Card>
      ))}
    </VStack>
  );
}

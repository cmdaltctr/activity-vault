// One trend chart card: title, hover readout, the uPlot canvas and a legend.
import { Badge, type BadgeVariant } from '@astryxdesign/core/Badge';
import { HStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { useChartHover } from '../../../shared/lib/use-chart-hover';
import { ChartCard } from '../../../shared/ui/ChartCard';
import { useTrendChart } from '../hooks/use-trend-chart';
import type { Readout, TrendChartBuilder } from '../lib/chart';

interface LegendItem {
  label: string;
  variant: BadgeVariant;
}

interface TrendChartCardProps<M> {
  title: string;
  model: M;
  build: TrendChartBuilder<M>;
  readout: (model: M, index: number | null) => Readout | null;
  legend: readonly LegendItem[];
}

export function TrendChartCard<M>({
  title,
  model,
  build,
  readout,
  legend,
}: TrendChartCardProps<M>) {
  const hover = useChartHover(model);
  const reading = readout(model, hover.index);
  const mount = useTrendChart(model, build, hover.onCursor);
  return (
    <ChartCard
      title={title}
      readout={
        reading !== null && (
          <HStack vAlign="center" gap={4} wrap="wrap">
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {reading.period}
            </Text>
            {reading.values.map((value) => (
              <Text key={value} type="supporting" weight="semibold" hasTabularNumbers>
                {value}
              </Text>
            ))}
          </HStack>
        )
      }
      mount={mount}
      legend={
        <HStack hAlign="center" vAlign="center" gap={3} wrap="wrap">
          {legend.map((item) => (
            <Badge key={item.label} label={item.label} variant={item.variant} />
          ))}
        </HStack>
      }
    />
  );
}

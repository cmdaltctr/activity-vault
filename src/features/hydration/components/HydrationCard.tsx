// Overview hydration card (task 4.2, ADR-017): average intake and sweat loss over the last
// 4 weeks and a daily intake vs sweat-loss chart. A profile with no hydration entries sees
// nothing, so the Overview page is unchanged for it.
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import { todayIso } from '../../../shared/lib/health-range';
import { useChartHover } from '../../../shared/lib/use-chart-hover';
import { LegendDot } from '../../../shared/ui/ChartCard';
import { useHydration } from '../hooks/use-hydration';
import { useHydrationChart } from '../hooks/use-hydration-chart';
import {
  buildHydrationModel,
  type HydrationChartModel,
  hoverReadout,
  summaryTiles,
} from '../lib/hydration';

interface HydrationCardProps {
  profileId: string;
}

function HydrationChart({ model }: { model: HydrationChartModel }) {
  const hover = useChartHover(model);
  const readout = hoverReadout(model, hover.index);
  const mount = useHydrationChart(model, hover.onCursor);
  return (
    <VStack gap={3}>
      <HStack hAlign="end" vAlign="center" gap={4} wrap="wrap">
        {readout !== null && (
          <>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {readout.period}
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {`Intake ${readout.intake}`}
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {`Sweat loss ${readout.estimated}`}
            </Text>
            {model.hasMeasured && (
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {`Measured ${readout.measured}`}
              </Text>
            )}
          </>
        )}
      </HStack>
      <VStack ref={mount} width="100%" />
      <HStack hAlign="center" vAlign="center" gap={6} wrap="wrap">
        <LegendDot variant="accent" label="Intake" />
        <LegendDot variant="warning" label="Estimated sweat loss" />
        {model.hasMeasured && <LegendDot variant="success" label="Measured sweat loss" />}
      </HStack>
    </VStack>
  );
}

export function HydrationCard({ profileId }: HydrationCardProps) {
  const summary = useHydration(profileId, 'weeks4', todayIso()).data;
  const model = useMemo(
    () => (summary?.hasData === true ? buildHydrationModel(summary) : null),
    [summary],
  );
  if (summary?.hasData !== true) return null;

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>Hydration</Heading>
          <Text type="supporting" color="secondary">
            Last 4 weeks
          </Text>
        </VStack>
        <Grid columns={{ minWidth: 165, max: 4 }} gap={3}>
          {summaryTiles(summary).map((tile) => (
            <VStack key={tile.label} gap={1}>
              <Text type="supporting" color="secondary" weight="medium">
                {tile.label}
              </Text>
              <Text type="label" weight="semibold" hasTabularNumbers>
                {tile.value}
              </Text>
            </VStack>
          ))}
        </Grid>
        {model === null ? (
          <Text type="supporting" color="secondary">
            No hydration logged in the last 4 weeks.
          </Text>
        ) : (
          <HydrationChart model={model} />
        )}
      </VStack>
    </Card>
  );
}

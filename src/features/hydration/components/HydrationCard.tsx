// Overview hydration card (task 4.2, ADR-017): average intake and sweat loss over the chosen
// period (7 Days, 4 Weeks, 1 Year or All) and a daily intake vs sweat-loss chart. A profile
// with no hydration entries sees nothing, so the Overview page is unchanged for it.
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useMemo, useState } from 'react';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';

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

type HydrationRange = Extract<HealthRange, 'days7' | 'weeks4' | 'year1' | 'all'>;

const RANGES: readonly { value: HydrationRange; label: string; period: string; empty: string }[] = [
  { value: 'days7', label: '7 Days', period: 'Last 7 days', empty: 'the last 7 days' },
  { value: 'weeks4', label: '4 Weeks', period: 'Last 4 weeks', empty: 'the last 4 weeks' },
  { value: 'year1', label: '1 Year', period: 'Last year', empty: 'the last year' },
  { value: 'all', label: 'All', period: 'All time', empty: 'any period' },
];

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
  const [range, setRange] = useState<HydrationRange>('weeks4');
  const period = RANGES.find((r) => r.value === range) ?? RANGES[1];
  const summary = useHydration(profileId, range, todayIso()).data;
  const model = useMemo(
    () => (summary?.hasData === true ? buildHydrationModel(summary) : null),
    [summary],
  );
  if (summary?.hasData !== true) return null;

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <VStack gap={1}>
            <Heading level={2}>Hydration</Heading>
            <Text type="supporting" color="secondary">
              {period?.period}
            </Text>
          </VStack>
          <SegmentedControl
            label="Hydration range"
            size="sm"
            value={range}
            onChange={(value) => {
              const next = RANGES.find((r) => r.value === value);
              if (next !== undefined) setRange(next.value);
            }}
          >
            {RANGES.map((r) => (
              <SegmentedControlItem key={r.value} value={r.value} label={r.label} />
            ))}
          </SegmentedControl>
        </HStack>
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
            {`No hydration logged in ${period?.empty ?? 'this period'}.`}
          </Text>
        ) : (
          <HydrationChart model={model} />
        )}
      </VStack>
    </Card>
  );
}

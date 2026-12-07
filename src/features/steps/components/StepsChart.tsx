// Steps vertical bar chart card with subtitle, hover readout and centred bottom legend.
// The uPlot mount element is a plain element sized by its Astryx parent (AGENTS.md
// section 10 exception).
import 'uplot/dist/uPlot.min.css';

import { Card } from '@astryxdesign/core/Card';
import { Heading, Text } from '@astryxdesign/core/Text';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { useCallback, useState } from 'react';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { StepsBucket } from '../../../ipc/bindings/StepsBucket';
import type { StepsGrouping } from '../../../ipc/bindings/StepsGrouping';
import { useStepsChart } from '../hooks/use-steps-chart';
import { chartSubtitle, formatBucketHover } from '../lib/chart';

interface StepsChartProps {
  buckets: readonly StepsBucket[];
  range: HealthRange;
  grouping: StepsGrouping;
}

export function StepsChart({ buckets, range, grouping }: StepsChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const handleHover = useCallback((index: number | null) => {
    setHoveredIndex(index);
  }, []);
  const mount = useStepsChart(buckets, range, grouping, handleHover);

  if (buckets.length === 0) return null;

  const hoveredBucket = hoveredIndex === null ? undefined : buckets[hoveredIndex];
  const hoverReadout = hoveredBucket === undefined ? null : formatBucketHover(hoveredBucket);

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={2}>{chartSubtitle(range, grouping)}</Heading>
          {hoverReadout !== null && (
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {hoverReadout}
            </Text>
          )}
        </HStack>
        <div ref={mount} />
        <HStack hAlign="center" vAlign="center" gap={2}>
          <StatusDot variant="accent" label="Total Steps" />
          <Text type="supporting" color="secondary">
            Total Steps
          </Text>
        </HStack>
      </VStack>
    </Card>
  );
}

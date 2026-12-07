// Heart Rate chart card with uPlot canvas, Astryx hover readout, and centred dot legend.
// The uPlot mount element is a plain div sized by its Astryx parent (AGENTS.md section 10).
import 'uplot/dist/uPlot.min.css';

import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useState } from 'react';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { useHeartRateChart } from '../hooks/use-heart-rate-chart';
import { type HeartRateChartModel, hoverReadout } from '../lib/chart';
import { rangeSubtitle } from '../lib/range';

interface HeartRateChartProps {
  model: HeartRateChartModel;
  range: HealthRange;
}

export function HeartRateChart({ model, range }: HeartRateChartProps) {
  const [hovered, setHovered] = useState<{ model: HeartRateChartModel; index: number } | null>(
    null,
  );
  const activeIndex = hovered?.model === model ? hovered.index : null;
  const readout = hoverReadout(model, activeIndex);
  const mount = useHeartRateChart(model, (index) => {
    setHovered(index === null ? null : { model, index });
  });

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={2}>{rangeSubtitle(range)}</Heading>
          {readout !== null && (
            <HStack vAlign="center" gap={4} wrap="wrap">
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {readout.period}
              </Text>
              {readout.kind === 'intraday' ? (
                <Text type="label" weight="semibold" hasTabularNumbers>
                  {readout.value}
                </Text>
              ) : (
                <>
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {`Resting ${readout.resting}`}
                  </Text>
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {`High ${readout.high}`}
                  </Text>
                </>
              )}
            </HStack>
          )}
        </HStack>
        <div ref={mount} />
        <HStack hAlign="center" vAlign="center" gap={6}>
          {model.kind === 'range' ? (
            <>
              <HStack vAlign="center" gap={2}>
                <StatusDot variant="accent" label="Resting heart rate series" />
                <Text type="supporting" color="secondary">
                  Resting
                </Text>
              </HStack>
              <HStack vAlign="center" gap={2}>
                <StatusDot variant="error" label="High heart rate series" />
                <Text type="supporting" color="secondary">
                  High
                </Text>
              </HStack>
            </>
          ) : (
            <HStack vAlign="center" gap={2}>
              <StatusDot variant="error" label="Heart rate series" />
              <Text type="supporting" color="secondary">
                Heart Rate
              </Text>
            </HStack>
          )}
        </HStack>
      </VStack>
    </Card>
  );
}

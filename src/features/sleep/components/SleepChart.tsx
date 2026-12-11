// Sleep chart card: stacked stage bars, the hovered bucket's stage times, and a stage legend.
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useState } from 'react';

import { useSleepChart } from '../hooks/use-sleep-chart';
import { hoverReadout, type SleepChartModel } from '../lib/chart';
import { chartTitle } from '../lib/summary';

export function SleepChart({ model }: { model: SleepChartModel }) {
  const [hover, setHover] = useState<{ model: SleepChartModel; index: number } | null>(null);
  const readout = hoverReadout(model, hover?.model === model ? hover.index : null);
  const mount = useSleepChart(model, (index) => {
    setHover(index === null ? null : { model, index });
  });

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={2}>{chartTitle(model.granularity)}</Heading>
          {readout !== null && (
            <HStack vAlign="center" gap={4} wrap="wrap">
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {readout.period}
              </Text>
              {readout.values.map((v) => (
                <Text key={v.label} type="supporting" color="secondary" hasTabularNumbers>
                  {`${v.label} ${v.value}`}
                </Text>
              ))}
            </HStack>
          )}
        </HStack>
        <VStack ref={mount} width="100%" />
        <HStack hAlign="center" vAlign="center" gap={3} wrap="wrap">
          {model.stages.map((stage) => (
            <Badge key={stage.key} variant={stage.badge} label={stage.label} />
          ))}
        </HStack>
      </VStack>
    </Card>
  );
}

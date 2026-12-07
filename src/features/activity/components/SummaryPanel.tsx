// Compact headline KPI tiles at the top of the activity page.
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { sport } from '../../../shared/lib/sports';
import { ColourSwatch } from '../../profiles/components/ColourSwatch';
import { heroItems } from '../lib/summary';

interface SummaryPanelProps {
  detail: ActivityDetail;
}

export function SummaryPanel({ detail }: SummaryPanelProps) {
  const colour = sport(detail.sport).colour;
  const heroes = heroItems(detail);
  return (
    <Grid columns={{ minWidth: 200, max: 4 }} gap={3}>
      {heroes.map((item) => (
        <Card key={item.label} elevation="low" padding={4}>
          <VStack gap={1}>
            <HStack gap={1.5} vAlign="center">
              {item.isAccented && <ColourSwatch colour={colour} size="sm" />}
              <Text type="supporting" color="secondary" weight="medium">
                {item.label}
              </Text>
            </HStack>
            <Text type="display-3" weight="bold" hasTabularNumbers>
              {item.value}
            </Text>
          </VStack>
        </Card>
      ))}
    </Grid>
  );
}

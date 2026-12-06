// The activity summary (task 8.2, spec activity-detail "Summary"). Hero KPI cards sit
// above a compact MetadataList card; all formatting rules live in `lib/summary.ts`.
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { Text } from '@astryxdesign/core/Text';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { sport } from '../../../shared/lib/sports';
import { ColourSwatch } from '../../profiles/components/ColourSwatch';
import { detailItems, heroItems } from '../lib/summary';

interface SummaryPanelProps {
  detail: ActivityDetail;
}

export function SummaryPanel({ detail }: SummaryPanelProps) {
  const colour = sport(detail.sport).colour;
  const heroes = heroItems(detail);
  const details = detailItems(detail);
  return (
    <VStack gap={4}>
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
      <Card elevation="low" padding={4}>
        <MetadataList columns="multi" orientation="vertical" label={{ position: 'top' }}>
          {details.map((item) => (
            <MetadataListItem key={item.label} label={item.label}>
              <Text hasTabularNumbers>{item.value}</Text>
            </MetadataListItem>
          ))}
        </MetadataList>
      </Card>
    </VStack>
  );
}

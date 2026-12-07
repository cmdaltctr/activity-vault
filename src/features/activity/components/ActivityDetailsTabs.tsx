// Tabbed Garmin Connect-style activity detail card: Stats, Laps and Time in Zones.
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/Layout';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { LapsTable } from './LapsTable';
import { StatsTab } from './StatsTab';
import { TimeInZonesTab } from './TimeInZonesTab';

type DetailTab = 'stats' | 'laps' | 'zones';

interface ActivityDetailsTabsProps {
  detail: ActivityDetail;
}

function asDetailTab(value: string): DetailTab {
  return value === 'laps' || value === 'zones' ? value : 'stats';
}

export function ActivityDetailsTabs({ detail }: ActivityDetailsTabsProps) {
  const [tab, setTab] = useState<DetailTab>('stats');

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <TabList
          value={tab}
          onChange={(value) => {
            setTab(asDetailTab(value));
          }}
          role="tablist"
          aria-label="Activity details"
          hasDivider
        >
          <Tab value="stats" label="Stats" panelId="activity-panel-stats" />
          <Tab value="laps" label="Laps" panelId="activity-panel-laps" />
          <Tab value="zones" label="Time in Zones" panelId="activity-panel-zones" />
        </TabList>

        {tab === 'stats' && (
          <VStack id="activity-panel-stats" role="tabpanel" aria-label="Stats">
            <StatsTab key={detail.id} detail={detail} />
          </VStack>
        )}
        {tab === 'laps' && (
          <VStack id="activity-panel-laps" role="tabpanel" aria-label="Laps">
            <LapsTable key={detail.id} detail={detail} />
          </VStack>
        )}
        {tab === 'zones' && (
          <VStack id="activity-panel-zones" role="tabpanel" aria-label="Time in Zones">
            <TimeInZonesTab hrZones={detail.hrZones} />
          </VStack>
        )}
      </VStack>
    </Card>
  );
}

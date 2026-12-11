// Tabbed Garmin Connect-style activity detail card: Stats, Laps and Time in Zones.
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/Layout';
import { useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { PillTabs } from '../../../shared/ui/PillTabs';
import { LapsTable } from './LapsTable';
import { StatsTab } from './StatsTab';
import { TimeInZonesTab } from './TimeInZonesTab';

type DetailTab = 'stats' | 'laps' | 'zones';

interface ActivityDetailsTabsProps {
  detail: ActivityDetail;
}

const DETAIL_TABS = [
  { id: 'stats', label: 'Stats' },
  { id: 'laps', label: 'Laps' },
  { id: 'zones', label: 'Time in Zones' },
] as const satisfies readonly { id: DetailTab; label: string }[];

export function ActivityDetailsTabs({ detail }: ActivityDetailsTabsProps) {
  const [tab, setTab] = useState<DetailTab>('stats');

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <PillTabs
          label="Activity details"
          tabs={DETAIL_TABS}
          value={tab}
          onChange={setTab}
          panelId={`activity-panel-${tab}`}
        />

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

// Training & Fitness page (tasks 3.3 and 5.3): Overview & Load, Gear and Weekly Reports
// tabs, all read from Garmin Connect JSON (ADR-017).
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Text';
import { useId, useState } from 'react';

import { PillTabs } from '../../../shared/ui/PillTabs';
import type { TrainingTab } from '../lib/view';
import { GearTab } from './GearTab';
import { OverviewLoadTab } from './OverviewLoadTab';
import { WeeklyReportsTab } from './WeeklyReportsTab';

const TRAINING_TABS = [
  { id: 'overview', label: 'Overview & Load' },
  { id: 'gear', label: 'Gear' },
  { id: 'weekly', label: 'Weekly Reports' },
] as const satisfies readonly { id: TrainingTab; label: string }[];

interface TrainingFitnessPageProps {
  profileId: string;
}

export function TrainingFitnessPage({ profileId }: TrainingFitnessPageProps) {
  const [tab, setTab] = useState<TrainingTab>('overview');
  const panelId = useId();
  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={3}>
            <Heading level={1}>Training & Fitness</Heading>
            <PillTabs
              label="Training & Fitness sections"
              tabs={TRAINING_TABS}
              value={tab}
              onChange={setTab}
              panelId={panelId}
              hasDivider={false}
            />
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack id={panelId} role="tabpanel">
            {tab === 'overview' && <OverviewLoadTab profileId={profileId} />}
            {tab === 'gear' && <GearTab profileId={profileId} />}
            {tab === 'weekly' && <WeeklyReportsTab profileId={profileId} />}
          </VStack>
        </LayoutContent>
      }
    />
  );
}

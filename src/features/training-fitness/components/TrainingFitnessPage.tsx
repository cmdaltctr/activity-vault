// Training & Fitness page (tasks 3.3 and 5.3): Overview & Load, Gear and Weekly Reports
// tabs, all read from Garmin Connect JSON (ADR-017).
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Heading } from '@astryxdesign/core/Text';
import { useState } from 'react';

import { isTrainingTab, type TrainingTab } from '../lib/view';
import { GearTab } from './GearTab';
import { OverviewLoadTab } from './OverviewLoadTab';
import { WeeklyReportsTab } from './WeeklyReportsTab';

interface TrainingFitnessPageProps {
  profileId: string;
}

export function TrainingFitnessPage({ profileId }: TrainingFitnessPageProps) {
  const [tab, setTab] = useState<TrainingTab>('overview');
  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={3}>
            <Heading level={1}>Training & Fitness</Heading>
            <TabList
              value={tab}
              hasDivider
              onChange={(value) => {
                if (isTrainingTab(value)) setTab(value);
              }}
            >
              <Tab value="overview" label="Overview & Load" />
              <Tab value="gear" label="Gear" />
              <Tab value="weekly" label="Weekly Reports" />
            </TabList>
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          {tab === 'overview' && <OverviewLoadTab profileId={profileId} />}
          {tab === 'gear' && <GearTab profileId={profileId} />}
          {tab === 'weekly' && <WeeklyReportsTab profileId={profileId} />}
        </LayoutContent>
      }
    />
  );
}

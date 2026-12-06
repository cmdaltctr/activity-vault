// The activity page (tasks 8.2 to 8.5, spec activity-detail): summary, route map, charts
// and laps. From the Astryx `detail-page` template: same frame, header and section gaps.
// It only composes; the rules live in ../lib and ../hooks.
import { Button } from '@astryxdesign/core/Button';
import { Layout, LayoutContent, LayoutHeader } from '@astryxdesign/core/Layout';
import { Section } from '@astryxdesign/core/Section';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Series } from '../../../ipc/bindings/Series';
import { sportName } from '../../../shared/lib/sports';
import { useActivity } from '../hooks/use-activity';
import { createCursorChannel } from '../lib/cursor';
import { routeCoordinates } from '../lib/route';
import { ActivityCharts } from './ActivityCharts';
import { LapsTable } from './LapsTable';
import { RouteMap } from './RouteMap';
import { SummaryPanel } from './SummaryPanel';

/** Height of the map section, on the Astryx size scale (a number is CSS pixels). */
const MAP_HEIGHT = 360;

interface ActivityPageProps {
  profileId: string;
  activityId: number;
  onBack: () => void;
}

function MapSection({ detail, series }: { detail: ActivityDetail; series: Series }) {
  // One channel per page: the charts publish the cursor index, the map marker listens.
  const [cursor] = useState(createCursorChannel);
  const coords = useMemo(() => routeCoordinates(series), [series]);
  return (
    <>
      {coords.length === 0 ? (
        <Section>
          <Text color="secondary">No GPS data for this activity</Text>
        </Section>
      ) : (
        <Section padding={0} height={MAP_HEIGHT}>
          <RouteMap coords={coords} positions={series} sportKey={detail.sport} cursor={cursor} />
        </Section>
      )}
      <ActivityCharts
        series={series}
        sportKey={detail.sport}
        syncKey={`activity-${String(detail.id)}`}
        onCursor={cursor.publish}
      />
    </>
  );
}

function Body({ profileId, activityId }: Omit<ActivityPageProps, 'onBack'>) {
  const { detail, series } = useActivity(profileId, activityId);
  const error = detail.error ?? series.error;
  if (error !== null) return <Text>{error.message}</Text>;
  if (detail.data === undefined || series.data === undefined) return <Spinner />;
  return (
    <VStack gap={4}>
      <Section>
        <SummaryPanel detail={detail.data} />
      </Section>
      <MapSection detail={detail.data} series={series.data} />
      {detail.data.laps.length > 0 && (
        <Section>
          <LapsTable detail={detail.data} />
        </Section>
      )}
    </VStack>
  );
}

function Title({ detail }: { detail: ActivityDetail | undefined }) {
  if (detail === undefined) return <Heading level={1}>Activity</Heading>;
  // Date and start time are in the summary, with the estimated time-zone flag (design D4).
  return (
    <Heading level={1} maxLines={1}>
      {sportName(detail.sport)}
    </Heading>
  );
}

export function ActivityPage({ profileId, activityId, onBack }: ActivityPageProps) {
  // The same query as the body, so the title costs no extra call.
  const { detail } = useActivity(profileId, activityId);
  return (
    <Layout
      height="fill"
      contentWidth={1000}
      defaultHasDividers
      header={
        <LayoutHeader hasDivider padding={4}>
          <VStack gap={3} hAlign="start">
            <Button label="Back" variant="ghost" size="sm" onClick={onBack} />
            <Title detail={detail.data} />
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent role="main">
          <Body profileId={profileId} activityId={activityId} />
        </LayoutContent>
      }
    />
  );
}

// The activity page (tasks 8.2 to 8.5, spec activity-detail): summary, route map, charts
// and laps. From the Astryx `detail-page` template: same frame, header and section gaps.
// It only composes; the rules live in ../lib and ../hooks.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { Series } from '../../../ipc/bindings/Series';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { sport, sportName } from '../../../shared/lib/sports';
import { type MapStylePreference, useMapStyle } from '../../../shared/lib/use-appearance';
import { ColourSwatch } from '../../profiles/components/ColourSwatch';
import { SendCourseDialog } from '../../transfer/components/SendCourseDialog';
import { useMapPacks } from '../../settings/hooks/use-offline-maps';
import { useActivity } from '../hooks/use-activity';
import { createCursorChannel } from '../lib/cursor';
import { isRouteCoveredByPacks } from '../lib/offline-map';
import { routeCoordinates } from '../lib/route';
import { activitySubtitle } from '../lib/summary';
import { ActivityCharts } from './ActivityCharts';
import { DownloadAreaDialog } from './DownloadAreaDialog';
import { LapsTable } from './LapsTable';
import { RouteMap } from './RouteMap';
import { SummaryPanel } from './SummaryPanel';

/** Height of the map card, in CSS pixels. */
const MAP_HEIGHT = 420;

interface ActivityPageProps {
  profileId: string;
  activityId: number;
  profile?: Profile;
  mountedWatches?: WatchStatus[];
  onBack: () => void;
}

function asMapStyle(value: string): MapStylePreference {
  return value === 'light' || value === 'dark' ? value : 'auto';
}

function MapSection({
  profile,
  mountedWatches,
  detail,
  series,
}: {
  profile: Profile | undefined;
  mountedWatches: WatchStatus[];
  detail: ActivityDetail;
  series: Series;
}) {
  // One channel per page: the charts publish the cursor index, the map marker listens.
  const [cursor] = useState(createCursorChannel);
  const [mapStyle, setMapStyle] = useMapStyle();
  const [courseOpen, setCourseOpen] = useState(false);
  const [downloadAreaOpen, setDownloadAreaOpen] = useState(false);
  const packsQuery = useMapPacks();
  const packs = useMemo(() => packsQuery.data ?? [], [packsQuery.data]);
  const packsKey = useMemo(() => packs.map((p) => p.id).join(','), [packs]);
  const coords = useMemo(() => routeCoordinates(series), [series]);
  const showDownloadArea = packsQuery.isSuccess && !isRouteCoveredByPacks(coords, packs);
  return (
    <>
      {coords.length === 0 ? (
        <Card variant="muted" padding={6}>
          <Text color="secondary">No GPS data for this activity</Text>
        </Card>
      ) : (
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
            <Heading level={2}>Route</Heading>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <SegmentedControl
                label="Map style"
                size="sm"
                value={mapStyle}
                onChange={(value) => {
                  setMapStyle(asMapStyle(value));
                }}
              >
                <SegmentedControlItem value="auto" label="Auto" />
                <SegmentedControlItem value="light" label="Light" />
                <SegmentedControlItem value="dark" label="Dark" />
              </SegmentedControl>
              {showDownloadArea && (
                <Button
                  label="Download map for this area"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setDownloadAreaOpen(true);
                  }}
                />
              )}
              <Button
                label="Send course to watch"
                size="sm"
                onClick={() => {
                  setCourseOpen(true);
                }}
              />
            </HStack>
          </HStack>
          <Card padding={0} elevation="low" height={MAP_HEIGHT}>
            <RouteMap
              coords={coords}
              positions={series}
              sportKey={detail.sport}
              cursor={cursor}
              packsKey={packsKey}
            />
          </Card>
          {downloadAreaOpen && (
            <DownloadAreaDialog
              detail={detail}
              coords={coords}
              onClose={() => {
                setDownloadAreaOpen(false);
              }}
            />
          )}
          {courseOpen && profile !== undefined && (
            <SendCourseDialog
              profile={profile}
              mountedWatches={mountedWatches}
              detail={detail}
              series={series}
              onClose={() => {
                setCourseOpen(false);
              }}
            />
          )}
        </VStack>
      )}
      <ActivityCharts
        detail={detail}
        series={series}
        sportKey={detail.sport}
        syncKey={`activity-${String(detail.id)}`}
        onCursor={cursor.publish}
      />
    </>
  );
}

function Body({
  profileId,
  activityId,
  profile,
  mountedWatches,
}: {
  profileId: string;
  activityId: number;
  profile: Profile | undefined;
  mountedWatches: WatchStatus[];
}) {
  const { detail, series } = useActivity(profileId, activityId);
  const error = detail.error ?? series.error;
  if (error !== null) return <Banner status="error" title={error.message} />;
  if (detail.data === undefined || series.data === undefined) {
    return <Spinner label="Loading activity" />;
  }
  return (
    <VStack gap={5}>
      <SummaryPanel detail={detail.data} />
      <MapSection
        profile={profile}
        mountedWatches={mountedWatches}
        detail={detail.data}
        series={series.data}
      />
      {detail.data.laps.length > 0 && <LapsTable detail={detail.data} />}
    </VStack>
  );
}

function Title({ detail }: { detail: ActivityDetail | undefined }) {
  if (detail === undefined) return <Heading level={1}>Activity</Heading>;
  return (
    <VStack gap={1}>
      <HStack gap={2} vAlign="center">
        <ColourSwatch colour={sport(detail.sport).colour} size="sm" />
        <Heading level={1} maxLines={1}>
          {sportName(detail.sport)}
        </Heading>
      </HStack>
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {activitySubtitle(detail)}
      </Text>
    </VStack>
  );
}

export function ActivityPage({
  profileId,
  activityId,
  profile,
  mountedWatches = [],
  onBack,
}: ActivityPageProps) {
  // The same query as the body, so the title costs no extra call.
  const { detail } = useActivity(profileId, activityId);
  return (
    <Layout
      height="fill"
      contentWidth={1040}
      defaultHasDividers
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={2} hAlign="start">
            <Button
              label="Back"
              icon={<Icon icon="chevronLeft" size="sm" />}
              variant="ghost"
              size="sm"
              onClick={onBack}
            />
            <Title detail={detail.data} />
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <Body
            profileId={profileId}
            activityId={activityId}
            profile={profile}
            mountedWatches={mountedWatches}
          />
        </LayoutContent>
      }
    />
  );
}

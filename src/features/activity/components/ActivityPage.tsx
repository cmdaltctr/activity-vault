// The activity page (tasks 8.2 to 8.5, spec activity-detail): headline tiles, tabbed
// stats/laps/zones card, route map and performance charts (stacked or side by side).
// It only composes; the rules live in ../lib and ../hooks.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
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
import { type ActivityLayout, useActivityLayout } from '../../../shared/lib/use-layout-prefs';
import { ColourSwatch } from '../../profiles/components/ColourSwatch';
import { useMapPacks } from '../../settings/hooks/use-offline-maps';
import { SendCourseDialog } from '../../transfer/components/SendCourseDialog';
import { useActivity } from '../hooks/use-activity';
import { createCursorChannel, type CursorChannel } from '../lib/cursor';
import { isRouteCoveredByPacks } from '../lib/offline-map';
import { type LngLat, routeCoordinates } from '../lib/route';
import { activitySubtitle } from '../lib/summary';
import { ActivityCharts } from './ActivityCharts';
import { ActivityDetailsTabs } from './ActivityDetailsTabs';
import { DownloadAreaDialog } from './DownloadAreaDialog';
import { RouteMap } from './RouteMap';
import { SummaryPanel } from './SummaryPanel';

/** Height of the map card in stacked mode, in CSS pixels (leaves room for charts below). */
const STACKED_MAP_HEIGHT = 340;
/** Taller map height in side-by-side mode so the map balances alongside the charts. */
const SIDE_BY_SIDE_MAP_HEIGHT = 560;
const STACKED_CONTENT_WIDTH = 1040;
const SIDE_BY_SIDE_CONTENT_WIDTH = 1440;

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

function asActivityLayout(value: string): ActivityLayout {
  return value === 'side-by-side' ? 'side-by-side' : 'stacked';
}

function RouteSection({
  profile,
  mountedWatches,
  detail,
  series,
  coords,
  cursor,
  mapHeight,
}: {
  profile: Profile | undefined;
  mountedWatches: WatchStatus[];
  detail: ActivityDetail;
  series: Series;
  coords: LngLat[];
  cursor: CursorChannel;
  mapHeight: number;
}) {
  const [mapStyle, setMapStyle] = useMapStyle();
  const [courseOpen, setCourseOpen] = useState(false);
  const [downloadAreaOpen, setDownloadAreaOpen] = useState(false);
  const packsQuery = useMapPacks();
  const packs = useMemo(() => packsQuery.data ?? [], [packsQuery.data]);
  const packsKey = useMemo(() => packs.map((p) => p.id).join(','), [packs]);
  const showDownloadArea = packsQuery.isSuccess && !isRouteCoveredByPacks(coords, packs);

  if (coords.length === 0) {
    return (
      <Card variant="muted" padding={6}>
        <Text color="secondary">No GPS data for this activity</Text>
      </Card>
    );
  }

  return (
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
      <Card padding={0} elevation="low" height={mapHeight}>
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
  );
}

function MapAndChartsSection({
  profile,
  mountedWatches,
  detail,
  series,
  isSideBySide,
}: {
  profile: Profile | undefined;
  mountedWatches: WatchStatus[];
  detail: ActivityDetail;
  series: Series;
  isSideBySide: boolean;
}) {
  // One channel per page: the charts publish the cursor index, the map marker listens.
  const [cursor] = useState(createCursorChannel);
  const coords = useMemo(() => routeCoordinates(series), [series]);
  const mapHeight = isSideBySide ? SIDE_BY_SIDE_MAP_HEIGHT : STACKED_MAP_HEIGHT;

  const routeBlock = (
    <RouteSection
      profile={profile}
      mountedWatches={mountedWatches}
      detail={detail}
      series={series}
      coords={coords}
      cursor={cursor}
      mapHeight={mapHeight}
    />
  );

  const chartsBlock = (
    <ActivityCharts
      detail={detail}
      series={series}
      sportKey={detail.sport}
      syncKey={`activity-${String(detail.id)}`}
      onCursor={cursor.publish}
    />
  );

  const stickyRouteStyle = {
    position: 'sticky' as const,
    top: 0,
    zIndex: 2,
    backgroundColor: 'var(--color-background-surface)',
  };

  if (isSideBySide && coords.length > 0) {
    return (
      <Grid
        data-testid="activity-side-by-side"
        columns={{ minWidth: 380, max: 2 }}
        gap={5}
        align="start"
      >
        <VStack style={stickyRouteStyle}>{routeBlock}</VStack>
        {chartsBlock}
      </Grid>
    );
  }

  return (
    <VStack gap={5}>
      {coords.length > 0 ? (
        <VStack data-testid="activity-sticky-route" paddingBlockEnd={3} style={stickyRouteStyle}>
          {routeBlock}
        </VStack>
      ) : (
        routeBlock
      )}
      {chartsBlock}
    </VStack>
  );
}

function Body({
  detail,
  series,
  error,
  profile,
  mountedWatches,
  isSideBySide,
}: {
  detail: ActivityDetail | undefined;
  series: Series | undefined;
  error: Error | null;
  profile: Profile | undefined;
  mountedWatches: WatchStatus[];
  isSideBySide: boolean;
}) {
  if (error !== null) return <Banner status="error" title={error.message} />;
  if (detail === undefined || series === undefined) {
    return <Spinner label="Loading activity" />;
  }
  return (
    <VStack gap={5}>
      <SummaryPanel detail={detail} />
      <ActivityDetailsTabs detail={detail} />
      <MapAndChartsSection
        profile={profile}
        mountedWatches={mountedWatches}
        detail={detail}
        series={series}
        isSideBySide={isSideBySide}
      />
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
  const { detail, series } = useActivity(profileId, activityId);
  const [layout, setLayout] = useActivityLayout();
  const hasGps = useMemo(
    () => series.data !== undefined && routeCoordinates(series.data).length > 0,
    [series.data],
  );
  const isSideBySide = layout === 'side-by-side' && hasGps;
  const error = detail.error ?? series.error;

  return (
    <Layout
      height="fill"
      contentWidth={isSideBySide ? SIDE_BY_SIDE_CONTENT_WIDTH : STACKED_CONTENT_WIDTH}
      defaultHasDividers
      header={
        <LayoutHeader hasDivider padding={5}>
          <HStack hAlign="between" vAlign="end" gap={3} wrap="wrap">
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
            {hasGps && (
              <SegmentedControl
                label="Activity layout"
                size="sm"
                value={layout}
                onChange={(value) => {
                  setLayout(asActivityLayout(value));
                }}
              >
                <SegmentedControlItem value="stacked" label="Stacked" />
                <SegmentedControlItem value="side-by-side" label="Side by side" />
              </SegmentedControl>
            )}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <Body
            detail={detail.data}
            series={series.data}
            error={error}
            profile={profile}
            mountedWatches={mountedWatches}
            isSideBySide={isSideBySide}
          />
        </LayoutContent>
      }
    />
  );
}

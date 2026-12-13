// The Routes page (task 5.1, design D8, spec saved-routes): the saved routes in a full-width
// section under the header, then a split view: the map preview on the left (sticky while the
// page scrolls) and the route details or the builder on the right, with a draggable divider.
// The split stacks on narrow widths (map, then panel). It only composes; the state lives in
// ../hooks and the maths in ../lib.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { useMapPacks } from '../../settings/hooks/use-offline-maps';
import { SendCourseDialog } from '../../transfer/components/SendCourseDialog';
import { SummaryRow } from '../../transfer/components/SummaryRow';
import type { WorkoutHandoff } from '../../transfer/lib/handoff';
import { routeErrorMessage } from '../hooks/use-routes';
import { type RoutesPageState, useRoutesPage } from '../hooks/use-routes-page';
import { metricItems } from '../lib/metrics';
import { RouteBuilderPanel } from './RouteBuilderPanel';
import { DeleteRouteDialog, RouteMetadataDialog } from './RouteDialogs';
import { RouteDetailHeader } from './RouteDetailHeader';
import { RouteList } from './RouteList';
import { RoutePreviewMap } from './RoutePreviewMap';
import { RoutesSplit } from './RoutesSplit';

/** The map fills most of the window height, so it stays useful while the panel scrolls. */
const MAP_HEIGHT = '70vh';

/** Shortest the map card gets on a short window, in CSS pixels. */
const MAP_MIN_HEIGHT = 400;

interface RoutesPageProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  /** A route to select on arrival, for example from a calendar link. Unknown IDs are ignored. */
  initialRouteId?: string | undefined;
  /** A workout being built: the page opens the builder and returns once the route is saved. */
  forWorkout?: WorkoutHandoff | undefined;
  /** Returns to the workout with the saved route's ID, or `null` to go back without one. */
  onWorkoutRouteDone?: ((routeId: string | null) => void) | undefined;
}

function WorkoutHandoffBanner({
  handoff,
  onBack,
}: {
  handoff: WorkoutHandoff;
  onBack: () => void;
}) {
  const name = handoff.draft.name.trim();
  return (
    <Banner
      status="info"
      collapsible={false}
      title={name.length > 0 ? `New route for "${name}"` : 'New route for your workout'}
      description="Save the route to go back to the workout with it selected."
      endContent={<Button label="Back to workout" size="sm" onClick={onBack} />}
    />
  );
}

function Messages({ page }: { page: RoutesPageState }) {
  const { message, isMissing, route } = page;
  return (
    <>
      {message !== null && (
        <Banner
          status={message.status}
          collapsible={false}
          title={message.title}
          {...(message.description === undefined ? {} : { description: message.description })}
        />
      )}
      {isMissing && (
        <Banner
          status="info"
          collapsible={false}
          title="That route is no longer saved"
          description="It may have been deleted. Pick another route or draw a new one."
        />
      )}
      {route.error !== null && (
        <Banner
          status="error"
          collapsible={false}
          title="Could not open the route"
          description={routeErrorMessage(route.error, 'The route could not be read.')}
        />
      )}
    </>
  );
}

function DetailHeader({ page }: { page: RoutesPageState }) {
  const routeData = page.isBuilding ? undefined : page.route.data;
  if (routeData === undefined) return null;
  return (
    <RouteDetailHeader
      route={routeData}
      hasWatch={page.watch.hasWatch}
      isWatchMounted={page.watch.isMounted}
      onSend={() => {
        page.openDialog('send');
      }}
      onEditDetails={() => {
        page.openDialog('metadata');
      }}
      onEditWaypoints={page.startEditing}
      onDelete={() => {
        page.openDialog('delete');
      }}
    />
  );
}

function MapSection({ page, packsKey }: { page: RoutesPageState; packsKey: string }) {
  const { mapView, isBuilding, builder } = page;
  return (
    <Card padding={0} elevation="low" height={MAP_HEIGHT} minHeight={MAP_MIN_HEIGHT}>
      {mapView === null ? (
        <EmptyState
          title="No route selected"
          description="Pick a saved route, draw a new one, or import a GPX file."
        />
      ) : (
        <RoutePreviewMap
          coords={mapView.coords}
          waypoints={mapView.waypoints}
          sportKey={mapView.sportKey}
          fitTo={page.fitTo}
          onMapClick={isBuilding ? builder.actions.add : undefined}
          packsKey={packsKey}
        />
      )}
    </Card>
  );
}

function SidePanel({ page }: { page: RoutesPageState }) {
  const { mapView, isBuilding } = page;
  const isLoading = !isBuilding && page.activeId !== null && page.route.isPending;
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <DetailHeader page={page} />
        {isLoading && <Spinner label="Loading route" />}
        {isBuilding ? (
          <>
            <Text type="supporting" color="secondary">
              Click the map to add waypoints in order.
            </Text>
            <RouteBuilderPanel
              builder={page.builder}
              isSaving={page.actions.save.isPending}
              saveError={page.saveError}
              onFindPlace={page.findPlace}
              onSave={() => void page.saveDraft()}
              onCancel={page.cancelBuilding}
            />
          </>
        ) : (
          mapView === null &&
          !isLoading && (
            <Text type="supporting" color="secondary">
              Select a saved route to see its details here.
            </Text>
          )
        )}
        {mapView !== null && <SummaryRow items={metricItems(mapView.metrics)} />}
      </VStack>
    </Card>
  );
}

function PageDialogs({
  page,
  profile,
  mountedWatches,
}: { page: RoutesPageState } & RoutesPageProps) {
  const route = page.route.data;
  if (route === undefined || page.isBuilding) return null;
  switch (page.dialog) {
    case 'send':
      return (
        <SendCourseDialog
          profile={profile}
          mountedWatches={mountedWatches}
          route={route}
          onClose={page.closeDialog}
        />
      );
    case 'metadata':
      return (
        <RouteMetadataDialog
          route={route}
          onSave={page.actions.updateMetadata.mutateAsync}
          onClose={page.closeDialog}
        />
      );
    case 'delete':
      return (
        <DeleteRouteDialog
          route={route}
          onCancel={page.closeDialog}
          onConfirm={page.confirmDelete}
        />
      );
    default:
      return null;
  }
}

function workoutLink(props: RoutesPageProps) {
  const { forWorkout, onWorkoutRouteDone } = props;
  if (forWorkout === undefined || onWorkoutRouteDone === undefined) return undefined;
  return { sport: forWorkout.draft.sport, onSaved: onWorkoutRouteDone };
}

export function RoutesPage(props: RoutesPageProps) {
  const { forWorkout, onWorkoutRouteDone } = props;
  const page = useRoutesPage(
    props.profile,
    props.mountedWatches,
    props.initialRouteId,
    workoutLink(props),
  );
  const packs = useMapPacks();
  const packsKey = useMemo(() => (packs.data ?? []).map((p) => p.id).join(','), [packs.data]);

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={1}>
            <Heading level={1}>Routes</Heading>
            <Text type="supporting" color="secondary">
              Keep routes to follow, check their distance and climb, and send them to your watch as
              courses.
            </Text>
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            {forWorkout !== undefined && onWorkoutRouteDone !== undefined && (
              <WorkoutHandoffBanner
                handoff={forWorkout}
                onBack={() => {
                  onWorkoutRouteDone(null);
                }}
              />
            )}
            <Messages page={page} />
            <RouteList
              routes={page.list.data}
              loadError={
                page.list.error === null
                  ? null
                  : routeErrorMessage(page.list.error, 'The routes file could not be read.')
              }
              selectedId={page.isBuilding ? null : page.activeId}
              isImporting={page.actions.importGpx.isPending}
              onSelect={page.select}
              onNew={page.startNew}
              onImport={() => void page.importGpx()}
            />
            <RoutesSplit
              map={<MapSection page={page} packsKey={packsKey} />}
              panel={<SidePanel page={page} />}
            />
          </VStack>
          <PageDialogs page={page} {...props} />
        </LayoutContent>
      }
    />
  );
}

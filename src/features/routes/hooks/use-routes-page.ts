// State of the Routes page (design D8): which route is selected (tolerating an unknown
// `routeId` from a calendar link), whether the builder is open, which dialog shows, where the
// map should fit, and the save, import and delete flows with their messages.
import { useMemo, useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { emptyDraft, type RouteDraft } from '../lib/draft';
import { boundsCorners, type LngLat, routeSport } from '../lib/geo';
import { draftMetrics, type RouteMetrics, savedRouteMetrics } from '../lib/metrics';
import { toLngLat } from '../lib/route-map';
import { useRouteBuilder } from './use-route-builder';
import { useRouteSelection } from './use-route-selection';
import { useRouteFlows } from './use-route-flows';
import { useRouteActions, useRouteList, useSavedRoute } from './use-routes';

import type { Dialog } from './use-route-flows';

function watchState(profile: Profile, mountedWatches: WatchStatus[]) {
  return {
    hasWatch: profile.watches.length > 0,
    isMounted: profile.watches.some((w) => mountedWatches.some((m) => m.unitId === w.unitId)),
  };
}

/** What the map and metrics bar show: the builder's draft, or the selected route. */
interface MapView {
  coords: LngLat[];
  waypoints: readonly RouteWaypoint[];
  sportKey: string;
  metrics: RouteMetrics;
}

const NO_WAYPOINTS: readonly RouteWaypoint[] = [];

function mapViewOf(isBuilding: boolean, draft: RouteDraft, route: SavedRoute | undefined) {
  if (isBuilding) {
    const line = draft.planned === null ? draft.waypoints : draft.planned.points;
    return {
      coords: toLngLat(line),
      waypoints: draft.waypoints,
      sportKey: draft.sport,
      metrics: draftMetrics(draft),
    };
  }
  if (route === undefined) return null;
  return {
    coords: toLngLat(route.points),
    waypoints: NO_WAYPOINTS,
    sportKey: route.sport,
    metrics: savedRouteMetrics(route),
  };
}

/** Resolves the selected ID against the list: an unknown ID (a deleted route) selects nothing. */
function useActiveRoute(
  profileId: string,
  routes: readonly SavedRouteSummary[] | undefined,
  selectedId: string | null,
  deletingId: string | null,
) {
  // Wait for the list, so an unknown ID is never fetched.
  const isKnown = routes?.some((r) => r.id === selectedId) ?? false;
  const activeId = isKnown ? selectedId : null;
  // A route this page is deleting leaves the list before the selection is cleared: not "missing".
  const isMissing =
    selectedId !== null && routes !== undefined && !isKnown && selectedId !== deletingId;
  const route = useSavedRoute(profileId, activeId);
  const routeFit = useMemo(
    () => (route.data === undefined ? null : boundsCorners(route.data.bounds)),
    [route.data],
  );
  return { activeId, isMissing, route, routeFit };
}

function useMapView(
  isBuilding: boolean,
  draft: RouteDraft,
  route: SavedRoute | undefined,
): MapView | null {
  return useMemo(() => mapViewOf(isBuilding, draft, route), [isBuilding, draft, route]);
}

/** A route drawn for a workout being built: the page opens on a new draft in its sport. */
interface WorkoutRouteLink {
  sport: string;
  onSaved: (routeId: string) => void;
}

function startDraft(forWorkout: WorkoutRouteLink | undefined): RouteDraft {
  const draft = emptyDraft();
  return forWorkout === undefined ? draft : { ...draft, sport: routeSport(forWorkout.sport) };
}

export function useRoutesPage(
  profile: Profile,
  mountedWatches: WatchStatus[],
  initialRouteId: string | undefined,
  forWorkout?: WorkoutRouteLink,
) {
  const profileId = profile.id;
  const list = useRouteList(profileId);
  const actions = useRouteActions(profileId);
  const builder = useRouteBuilder(startDraft(forWorkout));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const selection = useRouteSelection(builder, initialRouteId, forWorkout !== undefined);
  const { selectedId, isBuilding, placeFit, startBuilding } = selection;
  const { activeId, isMissing, route, routeFit } = useActiveRoute(
    profileId,
    list.data,
    selectedId,
    deletingId,
  );
  const flows = useRouteFlows({
    actions,
    builder,
    route: route.data,
    select: selection.select,
    setMessage: selection.setMessage,
    setSaveError: selection.setSaveError,
    setSelectedId: selection.setSelectedId,
    setDeletingId,
    setDialog,
    onSaved: forWorkout?.onSaved,
  });

  const mapView = useMapView(isBuilding, builder.draft, route.data);
  const watch = watchState(profile, mountedWatches);
  // A new draft shows no route, so the map has nothing to fit to until a place is searched.
  const isNewDraft = isBuilding && builder.draft.id === null;

  return {
    list,
    mapView,
    watch,
    route,
    builder,
    actions,
    activeId,
    isMissing,
    isBuilding,
    dialog,
    message: selection.message,
    saveError: selection.saveError,
    fitTo: placeFit ?? (isNewDraft ? null : routeFit),
    select: selection.select,
    startNew: () => {
      startBuilding(null);
    },
    startEditing: () => {
      if (route.data !== undefined) startBuilding(route.data);
    },
    cancelBuilding: selection.cancelBuilding,
    findPlace: selection.findPlace,
    openDialog: setDialog,
    closeDialog: () => {
      setDialog(null);
    },
    ...flows,
  };
}

export type RoutesPageState = ReturnType<typeof useRoutesPage>;

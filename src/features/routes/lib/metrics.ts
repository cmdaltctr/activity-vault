// The Routes page metrics bar (design D8): distance, ascent, descent, point count and the
// moving time at the sport's default speed, for a saved route or the builder's draft.
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import { formatDuration } from '../../../shared/lib/dates';
import { formatDistance, formatElevation, whole } from '../../../shared/lib/units';
import type { SummaryItem } from '../../transfer/lib/workout-summary';
import type { RouteDraft } from './draft';
import { estimatedTimeS, straightLineDistanceM } from './geo';

export interface RouteMetrics {
  distanceM: number;
  ascentM: number | null;
  descentM: number | null;
  pointCount: number;
  estimatedTimeS: number;
}

/** Metrics of a saved route. */
export function savedRouteMetrics(route: SavedRoute): RouteMetrics {
  return {
    distanceM: route.distanceM,
    ascentM: route.ascentM,
    descentM: route.descentM,
    pointCount: route.points.length,
    estimatedTimeS: estimatedTimeS(route.distanceM, route.sport),
  };
}

/**
 * Metrics of the builder's draft: the snapped plan when there is one, otherwise the straight
 * lines between the waypoints, which have no elevation.
 */
export function draftMetrics(draft: RouteDraft): RouteMetrics {
  const { planned } = draft;
  if (planned !== null) {
    return {
      distanceM: planned.distanceM,
      ascentM: planned.ascentM,
      descentM: planned.descentM,
      pointCount: planned.points.length,
      estimatedTimeS: estimatedTimeS(planned.distanceM, draft.sport),
    };
  }
  const distanceM = straightLineDistanceM(draft.waypoints);
  return {
    distanceM,
    ascentM: null,
    descentM: null,
    pointCount: draft.waypoints.length,
    estimatedTimeS: estimatedTimeS(distanceM, draft.sport),
  };
}

/** The metrics as value-over-label pairs; a missing value is a dash. */
export function metricItems(metrics: RouteMetrics): SummaryItem[] {
  return [
    { value: formatDistance(metrics.distanceM), label: 'Distance' },
    { value: formatElevation(metrics.ascentM), label: 'Ascent' },
    { value: formatElevation(metrics.descentM), label: 'Descent' },
    { value: whole.format(metrics.pointCount), label: 'Points' },
    {
      value: formatDuration(metrics.distanceM > 0 ? metrics.estimatedTimeS : null),
      label: 'Estimated time',
    },
  ];
}

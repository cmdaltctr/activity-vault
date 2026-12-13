// Words the Routes page shows for route sports, hill preferences and route sources.
import type { HillPreference } from '../../../ipc/bindings/HillPreference';
import type { RouteSource } from '../../../ipc/bindings/RouteSource';
import { sportName } from '../../../shared/lib/sports';
import { ROUTE_SPORTS } from './geo';

/** Selector options for the five route sports, named as everywhere else in the app. */
export const ROUTE_SPORT_OPTIONS = ROUTE_SPORTS.map((value) => ({
  value,
  label: sportName(value),
}));

/** Selector options for the router's hill preference. */
export const HILL_OPTIONS: { value: HillPreference; label: string }[] = [
  { value: 'flat', label: 'Avoid hills' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'hilly', label: 'Seek hills' },
];

const SOURCE_LABELS: Record<RouteSource, string> = {
  gpx: 'GPX',
  activity: 'Activity',
  manual: 'Drawn',
  routed: 'Snapped',
};

/** A short label for where a route came from. */
export function sourceLabel(source: RouteSource): string {
  return SOURCE_LABELS[source];
}

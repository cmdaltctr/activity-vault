// The route picker state of a schedule dialog or drawer: the shown choice and the save fields.
import { useState } from 'react';

import { type RouteLinkFields, routeLinkFields } from '../lib/route-link';
import { useCalendarRoutes } from './calendar-routes';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';

export interface RouteChoice {
  routes: SavedRouteSummary[];
  /** The selected route ID, or `null` for "No route". */
  value: string | null;
  onChange: (next: string | null) => void;
  /** What to send to `set_calendar_entry`. */
  fields: RouteLinkFields;
  /** Whether the owner picked a link or a clear. */
  isChanged: boolean;
}

/**
 * `currentRouteId` is the entry's stored link. Until the owner touches the picker nothing is
 * sent, so a saved date move keeps the link even while the route list is still loading.
 */
export function useRouteChoice(currentRouteId: string | null | undefined): RouteChoice {
  const { routes } = useCalendarRoutes();
  const [choice, setChoice] = useState<string | null | undefined>(undefined);
  const current = currentRouteId ?? null;
  const known = current !== null && routes.some((route) => route.id === current) ? current : null;
  const fields = routeLinkFields(current, choice);
  return {
    routes,
    value: choice === undefined ? known : choice,
    onChange: setChoice,
    fields,
    isChanged: fields.routeId !== null || fields.clearRoute,
  };
}

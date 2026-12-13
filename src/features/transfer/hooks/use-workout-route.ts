// The workout builder's default route (ADR-025): the saved template's route, the owner's choice,
// and the fields to save. Same rule as a calendar entry's route (design D5): an untouched picker
// sends nothing, so an update keeps the template's route.
import { useState } from 'react';

import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import { type RouteLinkFields, routeLinkFields } from '../../calendar/lib/route-link';
import { useRouteList } from '../../routes/hooks/use-routes';

export interface WorkoutRoute {
  routes: SavedRouteSummary[];
  /** The route shown in the picker, or `null` for "No route" (an unknown ID shows as none). */
  value: string | null;
  /** The shown route's summary, when it is a saved route. */
  selected: SavedRouteSummary | null;
  onChange: (next: string | null) => void;
  /** What to send to `save_workout_template`. */
  fields: RouteLinkFields;
  /** Starts again from a loaded or saved template's route (`null` for none), choice untouched. */
  load: (current: string | null, choice?: string) => void;
}

interface RouteState {
  current: string | null;
  /** `undefined` while the picker is untouched. */
  choice: string | null | undefined;
}

export function useWorkoutRoute(
  profileId: string,
  current: string | null,
  initialChoice?: string,
): WorkoutRoute {
  const list = useRouteList(profileId);
  const routes = list.data ?? [];
  const [state, setState] = useState<RouteState>({ current, choice: initialChoice });
  const shownId = state.choice === undefined ? state.current : state.choice;
  const selected = routes.find((route) => route.id === shownId) ?? null;
  return {
    routes,
    value: selected?.id ?? null,
    selected,
    onChange: (next) => {
      setState((prev) => ({ ...prev, choice: next }));
    },
    fields: routeLinkFields(state.current, state.choice),
    load: (next, choice) => {
      setState({ current: next, choice });
    },
  };
}

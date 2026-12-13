// The saved routes a calendar page can link to, the way to open one in the Routes view, and the
// way to draw a new one for a workout being built.
// A context, so the chips deep in the Month and Week grids need no extra props.
import { createContext, useContext } from 'react';

import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { WorkoutHandoff } from '../../transfer/lib/handoff';

interface CalendarRoutes {
  routes: SavedRouteSummary[];
  onOpenRoute: (routeId: string) => void;
  /** Opens the Routes builder for a new route, carrying an unsaved workout (ADR-025). */
  onNewRoute?: ((handoff: WorkoutHandoff) => void) | undefined;
}

const NO_ROUTES: CalendarRoutes = {
  routes: [],
  onOpenRoute: () => undefined,
};

export const CalendarRoutesContext = createContext<CalendarRoutes>(NO_ROUTES);

export function useCalendarRoutes(): CalendarRoutes {
  return useContext(CalendarRoutesContext);
}

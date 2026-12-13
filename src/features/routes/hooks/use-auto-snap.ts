// "Follow roads" (ADR-024): while the owner has it switched on, snap the draft to paths a
// moment after the last change, so the route follows the roads as they build it. Each change
// to the waypoints, sport or hill preference restarts the wait. Turning the switch off, or
// leaving the builder, cancels a wait that has not fired, so no request is sent. A request
// already in flight is not recalled; the builder's `snapGen` check decides whether its result
// still matches the draft.
import { useEffect, useRef } from 'react';

import type { HillPreference } from '../../../ipc/bindings/HillPreference';
import type { PlannedRoute } from '../../../ipc/bindings/PlannedRoute';
import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import { snapProblem } from '../lib/draft';
import type { RouteSport } from '../lib/geo';

/** How long the draft must stay unchanged before Follow roads asks the router. */
export const AUTO_SNAP_DELAY_MS = 800;

interface AutoSnapInput {
  enabled: boolean;
  waypoints: readonly RouteWaypoint[];
  sport: RouteSport;
  hill: HillPreference;
  planned: PlannedRoute | null;
  snap: () => Promise<void>;
}

export function useAutoSnap(input: AutoSnapInput): void {
  const { enabled, waypoints, sport, hill, planned } = input;
  // The timer calls the newest `snap`, which sees the newest draft.
  const snapRef = useRef(input.snap);
  useEffect(() => {
    snapRef.current = input.snap;
  });

  // `sport` and `hill` are listed so a change to either restarts the wait. A drop of
  // `planned` (an edit) does the same; a failed snap leaves it null and does not retry.
  useEffect(() => {
    if (!enabled || planned !== null || snapProblem(waypoints) !== null) return;
    const timer = setTimeout(() => {
      void snapRef.current();
    }, AUTO_SNAP_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [enabled, waypoints, sport, hill, planned]);
}

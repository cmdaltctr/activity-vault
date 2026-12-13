// The route builder's state (design D8, spec saved-routes "Interactive route preview and
// waypoint builder" and "Opt-in OpenStreetMap snap-to-path routing"). Placing, moving and
// removing waypoints is local. Only `snap()` sends the waypoints to FOSSGIS Valhalla: the
// owner clicks "Snap to paths", or switches "Follow roads" on (ADR-024), which runs `snap()`
// after each change once the owner pauses (`use-auto-snap.ts`). Any change to the waypoints, sport or hill
// preference drops the snapped plan, so the draft falls back to straight lines. A failed snap
// keeps every waypoint and shows the plain message. A snap that the owner has since made
// stale (an edit, a new hill preference or another draft) is abandoned: its result and its
// failure are both ignored.
import { useRef, useState } from 'react';

import type { HillPreference } from '../../../ipc/bindings/HillPreference';
import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import { snapRouteToPaths } from '../../../ipc/routes';
import {
  addWaypoint,
  draftToInput,
  moveWaypoint,
  removeWaypoint,
  type RouteDraft,
  snapProblem,
} from '../lib/draft';
import type { RouteSport } from '../lib/geo';
import { useAutoSnap } from './use-auto-snap';
import { routeErrorMessage } from './use-routes';

export interface RouteBuilder {
  draft: RouteDraft;
  hill: HillPreference;
  /** "Follow roads": snap automatically after each change. Off for every new session. */
  followRoads: boolean;
  isSnapping: boolean;
  snapError: string | null;
  /** Why "Snap to paths" is unavailable, or `null`. */
  snapBlocked: string | null;
  check: ReturnType<typeof draftToInput>;
  actions: {
    /** Starts over from `draft`, for a new route or editing a saved one. */
    load: (draft: RouteDraft) => void;
    add: (point: RouteWaypoint) => void;
    move: (index: number, offset: -1 | 1) => void;
    remove: (index: number) => void;
    clear: () => void;
    setSport: (sport: RouteSport) => void;
    setHill: (hill: HillPreference) => void;
    setFollowRoads: (on: boolean) => void;
    setName: (name: string) => void;
    setNotes: (notes: string) => void;
    useStraightLines: () => void;
    snap: () => Promise<void>;
  };
}

export function useRouteBuilder(initial: RouteDraft): RouteBuilder {
  const [draft, setDraft] = useState(initial);
  const [hill, setHillState] = useState<HillPreference>('balanced');
  const [followRoads, setFollowRoads] = useState(false);
  const [isSnapping, setSnapping] = useState(false);
  const [snapError, setSnapError] = useState<string | null>(null);
  // Bumped by every edit, load and snap start. A snap acts on its result only while its
  // generation is still the latest.
  const snapGen = useRef(0);

  // Drops any snap in flight: its result no longer matches the draft.
  function abandonSnap() {
    snapGen.current += 1;
    setSnapping(false);
  }

  // A patch that changes nothing (a repeated click, a move past the end) keeps the plan; an
  // empty patch is a deliberate reset to straight lines.
  function editGeometry(change: (draft: RouteDraft) => Partial<RouteDraft>) {
    abandonSnap();
    setSnapError(null);
    setDraft((current) => {
      const patch = change(current);
      const keys = Object.keys(patch) as (keyof RouteDraft)[];
      const isNoOp = keys.length > 0 && keys.every((key) => patch[key] === current[key]);
      return isNoOp ? current : { ...current, ...patch, planned: null };
    });
  }

  async function snap(): Promise<void> {
    const { waypoints, sport } = draft;
    if (isSnapping || snapProblem(waypoints) !== null) return;
    snapGen.current += 1;
    const gen = snapGen.current;
    setSnapError(null);
    setSnapping(true);
    try {
      const planned = await snapRouteToPaths(waypoints, sport, hill);
      if (gen !== snapGen.current) return;
      setDraft((current) => ({ ...current, planned }));
      setSnapping(false);
    } catch (error: unknown) {
      if (gen !== snapGen.current) return;
      setSnapError(routeErrorMessage(error, 'Could not snap the route to paths.'));
      setSnapping(false);
    }
  }

  useAutoSnap({
    enabled: followRoads,
    waypoints: draft.waypoints,
    sport: draft.sport,
    hill,
    planned: draft.planned,
    snap,
  });

  return {
    draft,
    hill,
    followRoads,
    isSnapping,
    snapError,
    snapBlocked: snapProblem(draft.waypoints),
    check: draftToInput(draft),
    actions: {
      load: (next) => {
        abandonSnap();
        setDraft(next);
        setHillState('balanced');
        setFollowRoads(false);
        setSnapError(null);
      },
      add: (point) => {
        editGeometry((d) => ({ waypoints: addWaypoint(d.waypoints, point) }));
      },
      move: (index, offset) => {
        editGeometry((d) => ({ waypoints: moveWaypoint(d.waypoints, index, offset) }));
      },
      remove: (index) => {
        editGeometry((d) => ({ waypoints: removeWaypoint(d.waypoints, index) }));
      },
      clear: () => {
        editGeometry(() => ({ waypoints: [] }));
      },
      setSport: (sport) => {
        editGeometry(() => ({ sport }));
      },
      setHill: (next) => {
        if (next === hill) return;
        setHillState(next);
        editGeometry(() => ({}));
      },
      setFollowRoads,
      setName: (name) => {
        setDraft((current) => ({ ...current, name }));
      },
      setNotes: (notes) => {
        setDraft((current) => ({ ...current, notes }));
      },
      useStraightLines: () => {
        editGeometry(() => ({}));
      },
      snap,
    },
  };
}

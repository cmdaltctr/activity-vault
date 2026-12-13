// Leg pills on the page of a multisport leg (spec activity-detail, "Legs of a multisport
// activity"; add-multisport-activities D4). Rust sends the legs of the file in leg order.
import { useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { multisportName, sportName } from '../../../shared/lib/sports';

/** What the page needs to show the leg pills; ids are leg activity ids as strings. */
export interface LegPills {
  /** "Triathlon", "Duathlon" or "Multisport". */
  kindName: string;
  /** One pill per leg, labelled "<leg number> <sport name>", e.g. "3 Cycling". */
  tabs: { id: string; label: string }[];
  /** The open leg. */
  value: string;
  /** Opens the chosen leg; choosing the open leg does nothing. */
  onChange: (id: string) => void;
}

/**
 * Leg pills for the page of `activityId`, or `null` (a single-session activity, or nothing to
 * show yet). While the requested activity loads, the pills of the last loaded detail stay
 * when the requested id is one of its legs, with that leg selected, so moving between legs
 * does not make the row blink. `onOpenLeg` opens another leg's page.
 */
export function useLegPills(
  activityId: number,
  detail: ActivityDetail | undefined,
  onOpenLeg?: (id: number) => void,
): LegPills | null {
  const [lastLoaded, setLastLoaded] = useState(detail);
  if (detail !== undefined && detail !== lastLoaded) setLastLoaded(detail);
  const shown = detail ?? lastLoaded;
  if (shown === undefined || shown.legs.length < 2) return null;
  const legs = shown.legs;
  if (!legs.some((leg) => leg.id === activityId)) return null;
  return {
    kindName: multisportName(shown.multisport ?? 'multisport'),
    tabs: legs.map((leg) => ({
      id: String(leg.id),
      label: `${String(leg.sessionIndex + 1)} ${sportName(leg.sport)}`,
    })),
    value: String(activityId),
    onChange: (id) => {
      const leg = legs.find((candidate) => String(candidate.id) === id);
      if (leg === undefined || leg.id === activityId) return;
      onOpenLeg?.(leg.id);
    },
  };
}

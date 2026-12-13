// The route link fields of a calendar save (design D5, spec training-calendar).
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';

export type RouteLinkFields = Pick<SetCalendarEntryInput, 'routeId' | 'clearRoute'>;

/** Leaves an entry's route link alone: a date move, or a new entry with no route. */
const KEEP_ROUTE: RouteLinkFields = { routeId: null, clearRoute: false };

/**
 * Turns the owner's route choice into the save fields.
 *
 * `choice` is `undefined` while the owner has not touched the control, `null` for "No route"
 * and a route ID for a link. An untouched control, or a choice equal to the current link, sends
 * neither a route nor a clear, so a date move never drops the link. Clearing a link that is not
 * there sends nothing.
 */
export function routeLinkFields(
  current: string | null | undefined,
  choice: string | null | undefined,
): RouteLinkFields {
  const linked = current ?? null;
  if (choice === undefined || choice === linked) return KEEP_ROUTE;
  if (choice === null) return { routeId: null, clearRoute: true };
  return { routeId: choice, clearRoute: false };
}

/** The name of a saved route, or `null` for no link or an unknown ID. */
export function linkedRouteName(
  routes: readonly { id: string; name: string }[],
  routeId: string | null | undefined,
): string | null {
  if (routeId === null || routeId === undefined) return null;
  return routes.find((route) => route.id === routeId)?.name ?? null;
}

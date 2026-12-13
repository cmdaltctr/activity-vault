// Paging for the saved routes grid: a short list first, then more on request, so a long
// library does not push the map and builder off screen.

/** Routes shown at first, and how many more each "Show more" adds. */
export const ROUTE_PAGE_SIZE = 3;

/** How many cards to show: the chosen limit, stretched in whole pages so the selected route stays visible. */
export function visibleRouteCount(limit: number, selectedIndex: number, total: number): number {
  const needed =
    selectedIndex < 0 ? 0 : Math.ceil((selectedIndex + 1) / ROUTE_PAGE_SIZE) * ROUTE_PAGE_SIZE;
  return Math.min(total, Math.max(limit, needed));
}

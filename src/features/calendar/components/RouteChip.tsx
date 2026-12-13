// A clickable chip with the linked route's name; opens that route in the Routes view.
// Shows nothing for no link or an unknown route ID (a route deleted after the link was made).
import { Button } from '@astryxdesign/core/Button';

import { useCalendarRoutes } from '../hooks/calendar-routes';
import { linkedRouteName } from '../lib/route-link';

export function RouteChip({ routeId }: { routeId: string | null | undefined }) {
  const { routes, onOpenRoute } = useCalendarRoutes();
  const name = linkedRouteName(routes, routeId);
  if (routeId === null || routeId === undefined || name === null) return null;
  return (
    <Button
      label={`Route: ${name}`}
      size="sm"
      variant="secondary"
      onClick={() => {
        onOpenRoute(routeId);
      }}
    />
  );
}

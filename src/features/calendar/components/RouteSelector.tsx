// "Route" picker for the schedule dialog, the drawer and the workout builders: one saved route or
// none, with an optional "New route..." action that opens the Routes builder (ADR-025).
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';

import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';

const NO_ROUTE = '__none__';

interface RouteSelectorProps {
  routes: SavedRouteSummary[];
  /** The selected route ID, or `null` for none. */
  value: string | null;
  onChange: (next: string | null) => void;
  label?: string;
  description?: string;
  /** Shows a "New route..." action; with it the picker shows even when no route is saved. */
  onNewRoute?: (() => void) | undefined;
}

function NewRouteButton({ onNewRoute }: { onNewRoute: () => void }) {
  return <Button label="New route..." size="sm" variant="secondary" onClick={onNewRoute} />;
}

/** Renders nothing when there are no saved routes to pick and no "New route..." action. */
export function RouteSelector({
  routes,
  value,
  onChange,
  label = 'Route',
  description = 'Optional. Pair this workout with a saved route.',
  onNewRoute,
}: RouteSelectorProps) {
  if (routes.length === 0) {
    if (onNewRoute === undefined) return null;
    return (
      <VStack gap={2} hAlign="start">
        <Text weight="semibold">{label}</Text>
        <Text type="supporting" color="secondary">
          No saved routes yet. Draw one to pair it with this workout.
        </Text>
        <NewRouteButton onNewRoute={onNewRoute} />
      </VStack>
    );
  }
  const options = [
    { value: NO_ROUTE, label: 'No route' },
    ...routes.map((route) => ({ value: route.id, label: route.name })),
  ];
  const selector = (
    <Selector
      label={label}
      description={description}
      value={value ?? NO_ROUTE}
      options={options}
      width="100%"
      onChange={(next) => {
        onChange(next === NO_ROUTE ? null : next);
      }}
    />
  );
  if (onNewRoute === undefined) return selector;
  return (
    <VStack gap={2} hAlign="start">
      {selector}
      <NewRouteButton onNewRoute={onNewRoute} />
    </VStack>
  );
}

// The builder's numbered waypoints with up, down and remove buttons (design D8: buttons, not
// drag and drop, so no extra dependency).
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';

import type { RouteWaypoint } from '../../../ipc/bindings/RouteWaypoint';
import { TrashIcon } from '../../../shared/lib/icons';

interface RouteWaypointListProps {
  waypoints: readonly RouteWaypoint[];
  onMove: (index: number, offset: -1 | 1) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
}

const position = (w: RouteWaypoint) => `${w.lat.toFixed(5)}, ${w.lon.toFixed(5)}`;

export function RouteWaypointList({
  waypoints,
  onMove,
  onRemove,
  onClear,
}: RouteWaypointListProps) {
  if (waypoints.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        Click the map to place the first waypoint. Waypoints join in order.
      </Text>
    );
  }
  const last = waypoints.length - 1;
  return (
    <VStack gap={2}>
      <HStack hAlign="between" vAlign="center">
        <Text weight="semibold" hasTabularNumbers>
          {`${String(waypoints.length)} ${waypoints.length === 1 ? 'waypoint' : 'waypoints'}`}
        </Text>
        <Button label="Clear all" size="sm" variant="ghost" onClick={onClear} />
      </HStack>
      <List density="compact" edge="outset">
        {waypoints.map((waypoint, index) => {
          const number = String(index + 1);
          return (
            <ListItem
              key={`${number}-${position(waypoint)}`}
              label={`Waypoint ${number}`}
              description={position(waypoint)}
              endContent={
                <HStack gap={1}>
                  <IconButton
                    label={`Move waypoint ${number} up`}
                    icon={<Icon icon="arrowUp" />}
                    size="sm"
                    variant="ghost"
                    isDisabled={index === 0}
                    onClick={() => {
                      onMove(index, -1);
                    }}
                  />
                  <IconButton
                    label={`Move waypoint ${number} down`}
                    icon={<Icon icon="arrowDown" />}
                    size="sm"
                    variant="ghost"
                    isDisabled={index === last}
                    onClick={() => {
                      onMove(index, 1);
                    }}
                  />
                  <IconButton
                    label={`Remove waypoint ${number}`}
                    icon={<Icon icon={TrashIcon} />}
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      onRemove(index);
                    }}
                  />
                </HStack>
              }
            />
          );
        })}
      </List>
    </VStack>
  );
}

// The selected route's title, sport, source and notes, with its actions: "Send to watch"
// (disabled until one of the profile's watches is plugged in), edit details, edit waypoints
// (drawn and snapped routes) and delete.
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';

import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import { badgeVariant, sport } from '../../../shared/lib/sports';
import { sourceLabel } from '../lib/labels';

interface RouteDetailHeaderProps {
  route: SavedRoute;
  hasWatch: boolean;
  isWatchMounted: boolean;
  onSend: () => void;
  onEditDetails: () => void;
  onEditWaypoints: () => void;
  onDelete: () => void;
}

function watchHint(hasWatch: boolean): string {
  return hasWatch
    ? 'Plug in your watch'
    : 'Link a Garmin watch during import first, then plug it in.';
}

export function RouteDetailHeader(props: RouteDetailHeaderProps) {
  const { route, hasWatch, isWatchMounted } = props;
  const meta = sport(route.sport);
  const notes = route.notes.trim();
  const canEditWaypoints = route.waypoints.length >= 2;
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="start" gap={3} wrap="wrap">
        <VStack gap={2}>
          <Heading level={2}>{route.name}</Heading>
          <HStack gap={2} vAlign="center">
            <Badge label={meta.name} variant={badgeVariant(meta.colour)} />
            <Token label={sourceLabel(route.source)} size="sm" />
          </HStack>
        </VStack>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Button
            label="Send to watch"
            variant="primary"
            size="sm"
            isDisabled={!isWatchMounted}
            {...(isWatchMounted ? {} : { tooltip: watchHint(hasWatch) })}
            onClick={props.onSend}
          />
          <Button label="Edit details" size="sm" onClick={props.onEditDetails} />
          {canEditWaypoints && (
            <Button label="Edit waypoints" size="sm" onClick={props.onEditWaypoints} />
          )}
          <Button label="Delete" size="sm" variant="ghost" onClick={props.onDelete} />
        </HStack>
      </HStack>
      {!isWatchMounted && (
        <Text type="supporting" color="secondary">
          {watchHint(hasWatch)}
        </Text>
      )}
      {notes.length > 0 && <Text color="secondary">{notes}</Text>}
    </VStack>
  );
}

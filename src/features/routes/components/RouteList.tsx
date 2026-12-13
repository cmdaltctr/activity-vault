// The saved routes section (design D8, spec saved-routes "Interactive route preview"): a
// full-width card with a wrapping grid of compact route cards. Each shows the name, the sport as
// a Badge in its sport colour, distance, ascent and where the route came from. "New route" opens
// the builder; "Import GPX" opens a native file dialog in Rust. The grid shows three routes at
// first; "Show more" adds three at a time and "Show fewer" folds it back.
import { useState } from 'react';

import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Token } from '@astryxdesign/core/Token';

import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import { AddIcon, ImportIcon } from '../../../shared/lib/icons';
import { badgeVariant, sport } from '../../../shared/lib/sports';
import { formatDistance, formatElevation } from '../../../shared/lib/units';
import { sourceLabel } from '../lib/labels';
import { ROUTE_PAGE_SIZE, visibleRouteCount } from '../lib/paging';

/** Narrowest a route card gets before the grid drops a column. */
const CARD_MIN_WIDTH = 260;

interface RouteListProps {
  routes: SavedRouteSummary[] | undefined;
  loadError: string | null;
  selectedId: string | null;
  isImporting: boolean;
  onSelect: (routeId: string) => void;
  onNew: () => void;
  onImport: () => void;
}

function routeDetails(route: SavedRouteSummary): string {
  return `${formatDistance(route.distanceM)} · ${formatElevation(route.ascentM)} ascent`;
}

function RouteRows({
  routes,
  selectedId,
  onSelect,
}: Pick<RouteListProps, 'selectedId' | 'onSelect'> & { routes: SavedRouteSummary[] }) {
  const [limit, setLimit] = useState(ROUTE_PAGE_SIZE);
  if (routes.length === 0) {
    return (
      <EmptyState
        title="No saved routes yet"
        description="Draw one on the map with New route, or import a GPX file."
        isCompact
      />
    );
  }
  const selectedIndex = routes.findIndex((route) => route.id === selectedId);
  const shown = visibleRouteCount(limit, selectedIndex, routes.length);
  const hasMore = shown < routes.length;
  return (
    <VStack gap={3}>
      <Grid columns={{ minWidth: CARD_MIN_WIDTH }} gap={3}>
        {routes.slice(0, shown).map((route) => {
          const meta = sport(route.sport);
          return (
            <Card key={route.id} padding={1} variant="muted">
              <List density="compact">
                <ListItem
                  label={route.name}
                  description={
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {routeDetails(route)}
                    </Text>
                  }
                  endContent={
                    <VStack gap={1} hAlign="end">
                      <Badge label={meta.name} variant={badgeVariant(meta.colour)} />
                      <Token label={sourceLabel(route.source)} size="sm" />
                    </VStack>
                  }
                  isSelected={route.id === selectedId}
                  onClick={() => {
                    onSelect(route.id);
                  }}
                />
              </List>
            </Card>
          );
        })}
      </Grid>
      {routes.length > ROUTE_PAGE_SIZE && (
        <HStack hAlign="center" gap={2}>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`Showing ${String(shown)} of ${String(routes.length)}`}
          </Text>
          <Button
            label={hasMore ? 'Show more' : 'Show fewer'}
            size="sm"
            variant="secondary"
            onClick={() => {
              setLimit(hasMore ? shown + ROUTE_PAGE_SIZE : ROUTE_PAGE_SIZE);
            }}
          />
        </HStack>
      )}
    </VStack>
  );
}

export function RouteList(props: RouteListProps) {
  const { routes, loadError, isImporting } = props;
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={2}>Saved routes</Heading>
          <HStack gap={2} wrap="wrap">
            <Button
              label="New route"
              size="sm"
              variant="primary"
              icon={<Icon icon={AddIcon} size="sm" />}
              onClick={props.onNew}
            />
            <Button
              label={isImporting ? 'Importing...' : 'Import GPX'}
              size="sm"
              icon={<Icon icon={ImportIcon} size="sm" />}
              isDisabled={isImporting}
              onClick={props.onImport}
            />
          </HStack>
        </HStack>
        {loadError !== null && (
          <Banner
            status="error"
            collapsible={false}
            title="Could not load routes"
            description={loadError}
          />
        )}
        {routes === undefined && loadError === null && <Spinner label="Loading routes" />}
        {routes !== undefined && (
          <RouteRows routes={routes} selectedId={props.selectedId} onSelect={props.onSelect} />
        )}
      </VStack>
    </Card>
  );
}

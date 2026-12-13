// Find a place to pan and zoom the builder map (design D8). It searches only when the owner
// presses Find, through the same Photon search as Settings > Offline maps, and sends only
// the typed words.
import { Banner } from '@astryxdesign/core/Banner';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import type { Bbox } from '../../../ipc/bindings/Bbox';
import type { PlaceResult } from '../../../ipc/bindings/PlaceResult';
import { searchMapPlaces } from '../../../ipc/maps';
import { SearchIcon } from '../../../shared/lib/icons';
import { routeErrorMessage } from '../hooks/use-routes';

function placeSubtitle(place: PlaceResult): string {
  return [place.region, place.country].filter((part) => part !== null).join(', ');
}

export function RoutePlaceSearch({ onPick }: { onPick: (bbox: Bbox) => void }) {
  const [query, setQuery] = useState('');
  const search = useMutation({ mutationFn: (words: string) => searchMapPlaces(words) });
  const trimmed = query.trim();

  function find() {
    if (trimmed.length === 0 || search.isPending) return;
    search.mutate(trimmed);
  }

  return (
    <VStack gap={2}>
      <HStack gap={2} vAlign="end">
        <TextInput
          label="Find a place"
          description="Only these words go to the Photon place search."
          placeholder="Town, street or park"
          size="sm"
          value={query}
          width="100%"
          onChange={setQuery}
          onKeyDown={(event) => {
            if (event.key === 'Enter') find();
          }}
        />
        <IconButton
          label="Find"
          tooltip="Find"
          size="sm"
          variant="primary"
          icon={<Icon icon={SearchIcon} size="sm" />}
          isLoading={search.isPending}
          isDisabled={trimmed.length === 0}
          onClick={find}
        />
      </HStack>
      {search.isError && (
        <Banner
          status="error"
          collapsible={false}
          title={routeErrorMessage(search.error, 'Place search failed. Try again.')}
        />
      )}
      {search.data?.length === 0 && (
        <Text type="supporting" color="secondary">
          No places found.
        </Text>
      )}
      {search.data !== undefined && search.data.length > 0 && (
        <List density="compact" edge="outset">
          {search.data.map((place, index) => (
            <ListItem
              key={`${place.name}-${String(index)}`}
              label={place.name}
              description={placeSubtitle(place)}
              onClick={() => {
                onPick(place.bbox);
              }}
            />
          ))}
        </List>
      )}
    </VStack>
  );
}

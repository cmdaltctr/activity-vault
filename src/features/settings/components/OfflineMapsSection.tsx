// Settings > Offline maps section (task 6.1, design D7, ADR-013): debounced Photon place
// search, size preview, live download progress + Cancel, and Saved maps list with Delete.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useState } from 'react';

import type { MapDownloadPhase } from '../../../ipc/bindings/MapDownloadPhase';
import type { MapDownloadProgress } from '../../../ipc/bindings/MapDownloadProgress';
import type { MapPack } from '../../../ipc/bindings/MapPack';
import type { PlaceResult } from '../../../ipc/bindings/PlaceResult';
import { formatLocalDate } from '../../../shared/lib/dates';
import { formatBboxDimensions, formatMapSize } from '../../activity/lib/offline-map';
import { useOfflineMaps } from '../hooks/use-offline-maps';

function phaseTitle(phase: MapDownloadPhase | undefined): string {
  switch (phase) {
    case 'resolving':
      return 'Finding map tiles...';
    case 'downloading_assets':
      return 'Caching map styles and fonts...';
    case 'downloading_tiles':
      return 'Downloading map tiles...';
    case 'finalising':
      return 'Verifying and saving pack...';
    case undefined:
      return 'Starting download...';
  }
}

function placeSubtitle(place: PlaceResult): string {
  const location = [place.region, place.country].filter((s): s is string => Boolean(s)).join(', ');
  const parts = [
    location,
    formatBboxDimensions(place.bbox),
    `${String(place.estimate.tileCount)} tiles`,
    `~${formatMapSize(place.estimate.estimatedBytes)}`,
  ].filter(Boolean);
  return parts.join(' · ');
}

function packSubtitle(pack: MapPack): string {
  const location = [pack.region, pack.country].filter((s): s is string => Boolean(s)).join(', ');
  const parts = [
    location,
    formatBboxDimensions(pack.bbox),
    formatMapSize(pack.sizeBytes),
    `Saved ${formatLocalDate(pack.createdAtUtc, 0)}`,
  ].filter(Boolean);
  return parts.join(' · ');
}

function progressDetails(progress: MapDownloadProgress | null): {
  label: string;
  isDeterminate: boolean;
  value: number;
  max: number;
  caption: string;
} {
  const label = phaseTitle(progress?.phase);
  if (progress?.phase === 'downloading_tiles' && progress.tilesTotal > 0) {
    return {
      label,
      isDeterminate: true,
      value: progress.tilesDone,
      max: progress.tilesTotal,
      caption: `${String(progress.tilesDone)} / ${String(progress.tilesTotal)} tiles · ${formatMapSize(progress.bytesDownloaded)} downloaded`,
    };
  }
  return { label, isDeterminate: false, value: 0, max: 1, caption: label };
}

function DownloadProgressCard({
  name,
  progress,
  onCancel,
}: {
  name: string;
  progress: MapDownloadProgress | null;
  onCancel: () => Promise<void>;
}) {
  const info = progressDetails(progress);
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <Text weight="semibold">{`Downloading ${name}`}</Text>
          <Button label="Cancel" size="sm" variant="secondary" clickAction={onCancel} />
        </HStack>
        <ProgressBar
          label={info.label}
          value={info.value}
          max={info.max}
          isIndeterminate={!info.isDeterminate}
          hasValueLabel={info.isDeterminate}
        />
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {info.caption}
        </Text>
      </VStack>
    </Card>
  );
}

function SearchResultsList({
  results,
  isDownloading,
  onDownload,
}: {
  results: PlaceResult[];
  isDownloading: boolean;
  onDownload: (place: PlaceResult) => Promise<void>;
}) {
  if (results.length === 0) return null;
  return (
    <List hasDividers density="compact" edge="flush">
      {results.map((place) => {
        const key = `${place.name}-${String(place.bbox.minLon)}-${String(place.bbox.minLat)}`;
        const overCap = place.estimate.exceedsCap;
        return (
          <ListItem
            key={key}
            label={place.name}
            description={
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {placeSubtitle(place)}
              </Text>
            }
            endContent={
              <Button
                label={overCap ? 'Over 250 MB' : 'Download'}
                size="sm"
                variant="secondary"
                isDisabled={overCap || isDownloading}
                {...(overCap
                  ? { tooltip: 'Exceeds the 250 MB cap per pack. Search a smaller city or region.' }
                  : {})}
                clickAction={() => onDownload(place)}
              />
            }
          />
        );
      })}
    </List>
  );
}

function DeletePackDialog({
  pack,
  onCancel,
  onConfirm,
}: {
  pack: MapPack;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      purpose="required"
      width={420}
    >
      <Layout
        header={<DialogHeader title={`Delete ${pack.name}?`} onOpenChange={onCancel} />}
        content={
          <LayoutContent>
            <Text color="secondary">
              {`This removes the offline map for ${pack.name} (${formatMapSize(pack.sizeBytes)}) across all profiles. You can download it again later while online.`}
            </Text>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onCancel} />
              <Button label="Delete map" variant="destructive" clickAction={onConfirm} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

function SavedPacksList({
  packs,
  isDownloading,
  deletingId,
  onRequestDelete,
}: {
  packs: MapPack[];
  isDownloading: boolean;
  deletingId: string | null;
  onRequestDelete: (pack: MapPack) => void;
}) {
  if (packs.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        No offline maps saved yet. Search for a city above or use "Download map for this area" on an
        activity page.
      </Text>
    );
  }
  return (
    <List hasDividers density="balanced" edge="flush">
      {packs.map((pack) => (
        <ListItem
          key={pack.id}
          label={pack.name}
          description={
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {packSubtitle(pack)}
            </Text>
          }
          endContent={
            <Button
              label="Delete"
              size="sm"
              variant="secondary"
              isDisabled={isDownloading || deletingId === pack.id}
              onClick={() => {
                onRequestDelete(pack);
              }}
            />
          }
        />
      ))}
    </List>
  );
}

export function OfflineMapsSection() {
  const maps = useOfflineMaps();
  const [pendingDelete, setPendingDelete] = useState<MapPack | null>(null);
  const isDownloading = maps.downloadingName !== null;

  return (
    <VStack gap={4}>
      <TextInput
        type="search"
        label="Search for a city or region"
        placeholder="e.g. Edinburgh, Lake District, Kyoto"
        description="Only the place name you type is sent to Photon search. Activity GPS tracks never leave your Mac."
        startIcon="search"
        hasClear
        value={maps.query}
        onChange={maps.setQuery}
        isLoading={maps.searching}
      />

      {maps.searchError !== null && (
        <Banner status="error" collapsible={false} title={maps.searchError} />
      )}

      <SearchResultsList
        results={maps.results}
        isDownloading={isDownloading}
        onDownload={async (place) => {
          await maps.startDownload({
            name: place.name,
            region: place.region,
            country: place.country,
            bbox: place.bbox,
          });
        }}
      />

      {maps.hasSearched &&
        !maps.searching &&
        maps.searchError === null &&
        maps.results.length === 0 && (
          <Text type="supporting" color="secondary">
            No matching places found. Try another town, city or region.
          </Text>
        )}

      {maps.downloadingName !== null && (
        <DownloadProgressCard
          name={maps.downloadingName}
          progress={maps.progress}
          onCancel={maps.cancelDownload}
        />
      )}

      {maps.downloadNotice !== null && (
        <Banner
          status={maps.downloadNotice.status}
          collapsible={false}
          isDismissable
          onDismiss={maps.dismissNotice}
          title={maps.downloadNotice.text}
        />
      )}

      {maps.downloadError !== null && (
        <Banner
          status="error"
          collapsible={false}
          isDismissable
          onDismiss={maps.dismissError}
          title={maps.downloadError}
        />
      )}

      <Divider />

      <VStack gap={2}>
        <Heading level={3}>Saved maps</Heading>
        {maps.packs.isLoading ? (
          <Spinner label="Loading saved maps..." />
        ) : maps.packs.error !== null ? (
          <Banner
            status="error"
            collapsible={false}
            title={
              maps.packs.error instanceof Error
                ? maps.packs.error.message
                : 'Could not read saved maps.'
            }
          />
        ) : (
          <SavedPacksList
            packs={maps.packs.data ?? []}
            isDownloading={isDownloading}
            deletingId={maps.deletingId}
            onRequestDelete={setPendingDelete}
          />
        )}
      </VStack>

      {pendingDelete !== null && (
        <DeletePackDialog
          pack={pendingDelete}
          onCancel={() => {
            setPendingDelete(null);
          }}
          onConfirm={async () => {
            const target = pendingDelete;
            setPendingDelete(null);
            await maps.removePack(target.id);
          }}
        />
      )}
    </VStack>
  );
}

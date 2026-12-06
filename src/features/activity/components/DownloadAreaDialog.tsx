// Modal dialog to download an offline map pack for an activity's padded route bounding box
// without sending route GPS coordinates to any search service (task 6.2, ADR-013).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Bbox } from '../../../ipc/bindings/Bbox';
import type { MapDownloadProgress } from '../../../ipc/bindings/MapDownloadProgress';
import type { MapPack } from '../../../ipc/bindings/MapPack';
import { formatLocalDate } from '../../../shared/lib/dates';
import { sportName } from '../../../shared/lib/sports';
import { OFFLINE_MAPS_QUERY_KEY } from '../../settings/hooks/use-offline-maps';
import {
  cancelSharedMapDownload,
  runSharedMapDownload,
  useMapDownloadStore,
} from '../../settings/lib/map-download-store';
import {
  estimateBboxPack,
  formatBboxDimensions,
  formatMapSize,
  paddedRouteBbox,
} from '../lib/offline-map';
import type { LngLat } from '../lib/route';

interface DownloadAreaDialogProps {
  detail: ActivityDetail;
  coords: LngLat[];
  onClose: () => void;
}

function defaultAreaLabel(detail: ActivityDetail): string {
  return `${sportName(detail.sport)} (${formatLocalDate(detail.startTimeUtc, detail.utcOffsetS)})`;
}

function validateAreaName(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return 'Enter a name for this offline map.';
  if (trimmed.length > 120) return 'Map name must be 120 characters or fewer.';
  return null;
}

function progressSummary(progress: MapDownloadProgress | null): string {
  if (progress === null) return 'Starting download...';
  switch (progress.phase) {
    case 'resolving':
      return 'Finding map tiles...';
    case 'downloading_assets':
      return 'Caching map styles and fonts...';
    case 'downloading_tiles':
      return progress.tilesTotal > 0
        ? `${String(progress.tilesDone)} / ${String(progress.tilesTotal)} tiles · ${formatMapSize(progress.bytesDownloaded)} downloaded`
        : 'Downloading map tiles...';
    case 'finalising':
      return 'Verifying and saving pack...';
  }
}

function DownloadAreaProgress({ progress }: { progress: MapDownloadProgress | null }) {
  const isDeterminate = progress?.phase === 'downloading_tiles' && progress.tilesTotal > 0;
  return (
    <VStack gap={2}>
      <ProgressBar
        label="Downloading offline map"
        value={isDeterminate ? progress.tilesDone : 0}
        max={isDeterminate ? progress.tilesTotal : 1}
        isIndeterminate={!isDeterminate}
        hasValueLabel={isDeterminate}
      />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {progressSummary(progress)}
      </Text>
    </VStack>
  );
}

function DownloadAreaForm({
  name,
  nameError,
  bbox,
  estimate,
  downloading,
  progress,
  cancelledNotice,
  problem,
  onNameChange,
}: {
  name: string;
  nameError: string | null;
  bbox: Bbox | null;
  estimate: ReturnType<typeof estimateBboxPack> | null;
  downloading: boolean;
  progress: MapDownloadProgress | null;
  cancelledNotice: boolean;
  problem: string | null;
  onNameChange: (next: string) => void;
}) {
  return (
    <>
      <TextInput
        label="Map name"
        description="Local label shown in Settings > Offline maps."
        value={name}
        onChange={onNameChange}
        isDisabled={downloading}
        hasAutoFocus
        {...(nameError === null ? {} : { status: { type: 'error', message: nameError } })}
      />
      {bbox !== null && estimate !== null && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {`Covers ${formatBboxDimensions(bbox)} (5 km padding around this route) · ${String(estimate.tileCount)} tiles · ~${formatMapSize(estimate.estimatedBytes)}`}
        </Text>
      )}
      <Text type="supporting" color="secondary">
        Downloads directly from OpenFreeMap using this area's bounds. Activity GPS tracks are never
        sent to any search service.
      </Text>
      {estimate?.exceedsCap && (
        <Banner
          status="warning"
          collapsible={false}
          title="This route's area exceeds the 250 MB cap per pack"
          description="Search for individual cities along the route in Settings > Offline maps instead."
        />
      )}
      {downloading && <DownloadAreaProgress progress={progress} />}
      {cancelledNotice && <Banner status="info" collapsible={false} title="Download cancelled." />}
      {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
    </>
  );
}

function useAreaDownload(bbox: Bbox | null) {
  const queryClient = useQueryClient();
  const shared = useMapDownloadStore();
  const [savedPack, setSavedPack] = useState<MapPack | null>(null);
  const downloading = shared.downloadingName !== null;

  async function start(name: string) {
    if (bbox === null || downloading || savedPack !== null) return;
    const saved = await runSharedMapDownload({ name, bbox }, async (pack) => {
      queryClient.setQueryData<MapPack[]>(OFFLINE_MAPS_QUERY_KEY, (prev) => [
        pack,
        ...(prev ?? []).filter((p) => p.id !== pack.id),
      ]);
      await queryClient.invalidateQueries({ queryKey: OFFLINE_MAPS_QUERY_KEY });
    });
    if (saved !== null) setSavedPack(saved);
  }

  return {
    downloading,
    progress: shared.progress,
    savedPack,
    problem: shared.error,
    cancelledNotice: shared.notice?.status === 'info',
    start,
    cancel: cancelSharedMapDownload,
  };
}

export function DownloadAreaDialog({ detail, coords, onClose }: DownloadAreaDialogProps) {
  const [name, setName] = useState(() => defaultAreaLabel(detail));
  const bbox = useMemo(() => paddedRouteBbox(coords), [coords]);
  const estimate = useMemo(() => (bbox === null ? null : estimateBboxPack(bbox)), [bbox]);
  const nameError = validateAreaName(name);
  const download = useAreaDownload(bbox);
  const canDownload =
    bbox !== null && estimate !== null && !estimate.exceedsCap && nameError === null;

  const safeClose = () => {
    if (!download.downloading) onClose();
  };

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) safeClose();
      }}
      purpose="form"
      width={480}
    >
      <Layout
        header={<DialogHeader title="Download map for this area" onOpenChange={safeClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {download.savedPack !== null ? (
                <Banner
                  status="success"
                  collapsible={false}
                  title={`Saved ${download.savedPack.name} (${formatMapSize(download.savedPack.sizeBytes)})`}
                  description="This area is now available offline in Light and Dark map modes across all profiles."
                />
              ) : (
                <DownloadAreaForm
                  name={name}
                  nameError={nameError}
                  bbox={bbox}
                  estimate={estimate}
                  downloading={download.downloading}
                  progress={download.progress}
                  cancelledNotice={download.cancelledNotice}
                  problem={download.problem}
                  onNameChange={setName}
                />
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              {download.downloading ? (
                <Button label="Cancel download" variant="secondary" clickAction={download.cancel} />
              ) : (
                <Button label={download.savedPack !== null ? 'Done' : 'Cancel'} onClick={onClose} />
              )}
              {download.savedPack === null && !download.downloading && (
                <Button
                  label="Download map"
                  variant="primary"
                  isDisabled={!canDownload}
                  clickAction={() => download.start(name.trim())}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

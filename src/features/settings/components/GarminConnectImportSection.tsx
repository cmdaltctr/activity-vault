// Settings section for importing a full Garmin Connect export folder or .zip via Finder,
// with a live progress bar and an info notice listing what imports (ADR-017). Reuses the
// profile's shared ImportRunner so only one import runs at a time.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';

import type { ImportPhase, ImportRunner } from '../../import/hooks/use-import-runner';
import {
  progressText,
  scanText,
  skippedEntriesText,
  summaryText,
} from '../../import/lib/import-counts';

interface GarminConnectImportSectionProps {
  runner: ImportRunner;
}

const IMPORTED_JSON_ITEMS: readonly string[] = [
  'DI-Connect-Wellness/: sleep and abnormal heart-rate alerts',
  'DI-Connect-Metrics/: VO2 Max, fitness age, training status and load',
  'DI-Connect-Aggregator/: hydration',
  'DI-Connect-Fitness/: gear, workouts, training plans and weekly reports',
];

type RunningPhase = Extract<ImportPhase, { name: 'scanning' | 'importing' }>;
type FinishedPhase = Extract<ImportPhase, { name: 'finished' }>;

function RunningProgress({ phase }: { phase: RunningPhase }) {
  const label =
    phase.name === 'scanning'
      ? scanText(phase.done, phase.total)
      : progressText(phase.done, phase.total);
  return (
    <ProgressBar
      label={label}
      value={phase.done}
      max={phase.total || 1}
      isIndeterminate={phase.total === 0}
      hasValueLabel
      formatValueLabel={(done, total) => `${String(done)} of ${String(total)} files`}
    />
  );
}

/** The summary line, with the skipped-entries note when there is one. */
function finishedDescription(counts: FinishedPhase['counts']): string {
  const skippedNote = skippedEntriesText(counts.skippedEntries);
  return skippedNote === null ? summaryText(counts) : `${summaryText(counts)}. ${skippedNote}`;
}

function FinishedBanner({ phase, onDismiss }: { phase: FinishedPhase; onDismiss: () => void }) {
  return (
    <Banner
      status={phase.counts.failed.length > 0 ? 'warning' : 'success'}
      collapsible={false}
      isDismissable
      onDismiss={onDismiss}
      title={phase.cancelled ? 'Import cancelled' : 'Garmin Connect import complete'}
      description={finishedDescription(phase.counts)}
    />
  );
}

function ImportProgressBlock({ phase, onDismiss }: { phase: ImportPhase; onDismiss: () => void }) {
  switch (phase.name) {
    case 'scanning':
    case 'importing':
      return <RunningProgress phase={phase} />;
    case 'finished':
      return <FinishedBanner phase={phase} onDismiss={onDismiss} />;
    case 'failed':
      return (
        <Banner
          status="error"
          collapsible={false}
          isDismissable
          onDismiss={onDismiss}
          title="Garmin Connect import failed"
          description={phase.message}
        />
      );
    default:
      return null;
  }
}

export function GarminConnectImportSection({ runner }: GarminConnectImportSectionProps) {
  return (
    <VStack gap={4}>
      <HStack gap={2} wrap="wrap">
        <Button
          label="Import folder"
          variant="primary"
          size="sm"
          isDisabled={runner.isBusy}
          onClick={() => {
            void runner.start({ kind: 'folder' });
          }}
        />
        <Button
          label="Import .zip"
          variant="secondary"
          size="sm"
          isDisabled={runner.isBusy}
          onClick={() => {
            void runner.start({ kind: 'zip' });
          }}
        />
        {runner.isBusy && (
          <Button label="Cancel" variant="ghost" size="sm" onClick={runner.cancel} />
        )}
      </HStack>

      <ImportProgressBlock phase={runner.phase} onDismiss={runner.dismiss} />

      <Banner status="info" collapsible={false} title="What Activity Vault imports">
        <VStack gap={2}>
          <Text type="supporting">
            Activity Vault automatically opens nested .zip files inside
            DI_CONNECT/DI-Connect-Uploaded-Files/ and imports all original .FIT activities, 24/7
            Heart Rate, 24/7 Steps and Personal Records. It also imports these Garmin Connect JSON
            files:
          </Text>
          <VStack gap={1}>
            {IMPORTED_JSON_ITEMS.map((item) => (
              <Text key={item} type="supporting" color="secondary">
                {`• ${item}`}
              </Text>
            ))}
          </VStack>
          <Text type="supporting">
            Account and profile files are skipped and never copied. Duplicates are skipped safely.
          </Text>
        </VStack>
      </Banner>
    </VStack>
  );
}

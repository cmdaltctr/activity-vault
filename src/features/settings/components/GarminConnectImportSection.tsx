// Settings section for importing a full Garmin Connect export folder or .zip via Finder,
// with a live progress bar and an info notice explaining which JSON-only export files are
// not used yet. Reuses the profile's shared ImportRunner so only one import runs at a time.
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

const UNSUPPORTED_JSON_ITEMS: readonly string[] = [
  'DI-Connect-Wellness/ (*_sleepData.json and *_AbnormalHrEvents.json)',
  'DI-Connect-Metrics/ (VO2 Max and Training History JSONs)',
  'DI-Connect-Fitness/ (gear.json, trainingPlan.json, workout.json and weekly_training_report.json)',
  'DI-Connect-Aggregator/HydrationLogFile_*.json',
];

function ImportProgressBlock({ phase, onDismiss }: { phase: ImportPhase; onDismiss: () => void }) {
  if (phase.name === 'scanning' || phase.name === 'importing') {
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
  if (phase.name === 'finished') {
    const skippedNote = skippedEntriesText(phase.counts.skippedEntries);
    const description =
      skippedNote === null
        ? summaryText(phase.counts)
        : `${summaryText(phase.counts)}. ${skippedNote}`;
    return (
      <Banner
        status={phase.counts.failed.length > 0 ? 'warning' : 'success'}
        collapsible={false}
        isDismissable
        onDismiss={onDismiss}
        title={phase.cancelled ? 'Import cancelled' : 'Garmin Connect import complete'}
        description={description}
      />
    );
  }
  if (phase.name === 'failed') {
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
  }
  return null;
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

      <Banner status="info" collapsible={false} title="What imports now and what is not used yet">
        <VStack gap={2}>
          <Text type="supporting">
            Activity Vault automatically opens nested .zip files inside
            DI_CONNECT/DI-Connect-Uploaded-Files/ and imports all original .FIT activities, 24/7
            Heart Rate, 24/7 Steps and Personal Records. Duplicates are skipped safely.
          </Text>
          <Text type="supporting" weight="semibold">
            Not used yet (JSON-only export files):
          </Text>
          <VStack gap={1}>
            {UNSUPPORTED_JSON_ITEMS.map((item) => (
              <Text key={item} type="supporting" color="secondary">
                {`• ${item}`}
              </Text>
            ))}
          </VStack>
        </VStack>
      </Banner>
    </VStack>
  );
}

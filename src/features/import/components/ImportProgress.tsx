// Import progress and summary in the header (task 5.5, spec activity-import "Import progress
// and summary"): "files done of total" with Cancel, then the counts, with the failed files
// and their reasons one click away. Renders nothing while no import has run.
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { useState } from 'react';

import type { ImportPhase, ImportRunner } from '../hooks/use-import-runner';
import {
  type ImportCounts,
  progressText,
  scanText,
  skippedEntriesText,
  summaryText,
} from '../lib/import-counts';

type Finished = Extract<ImportPhase, { name: 'finished' }>;

function Running({
  text,
  done,
  total,
  runner,
}: {
  text: string;
  done: number;
  total: number;
  runner: ImportRunner;
}) {
  return (
    <HStack gap={2} vAlign="center">
      <Text hasTabularNumbers>{text}</Text>
      <VStack width="calc(var(--spacing-12) * 3)">
        <ProgressBar
          label={text}
          isLabelHidden
          value={done}
          max={Math.max(total, 1)}
          isIndeterminate={total === 0}
        />
      </VStack>
      <Button label="Cancel" size="sm" onClick={runner.cancel} />
    </HStack>
  );
}

function FailedFiles({ counts, onClose }: { counts: ImportCounts; onClose: () => void }) {
  const skipped = skippedEntriesText(counts.skippedEntries);
  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      width={520}
    >
      <Layout
        header={<DialogHeader title="Import details" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Text hasTabularNumbers>{summaryText(counts)}</Text>
              {skipped !== null && <Text>{skipped}</Text>}
              {counts.failed.length > 0 && (
                <List hasDividers density="compact">
                  {counts.failed.map((failure, position) => (
                    <ListItem
                      key={`${String(position)}-${failure.name}`}
                      label={failure.name}
                      description={<Text type="supporting">{failure.reason}</Text>}
                    />
                  ))}
                </List>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack hAlign="end">
              <Button label="Close" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

function Summary({ phase, runner }: { phase: Finished; runner: ImportRunner }) {
  const [isDetailsOpen, setDetailsOpen] = useState(false);
  const { counts } = phase;
  const hasDetails = counts.failed.length > 0 || counts.skippedEntries > 0;
  const text = phase.total === 0 ? 'No activity files were found.' : summaryText(counts);
  return (
    <HStack gap={2} vAlign="center">
      <Text hasTabularNumbers>{phase.cancelled ? `Import cancelled: ${text}` : text}</Text>
      {hasDetails && (
        <Button
          label="Details"
          size="sm"
          onClick={() => {
            setDetailsOpen(true);
          }}
        />
      )}
      <Button label="Dismiss" size="sm" variant="ghost" onClick={runner.dismiss} />
      {isDetailsOpen && (
        <FailedFiles
          counts={counts}
          onClose={() => {
            setDetailsOpen(false);
          }}
        />
      )}
    </HStack>
  );
}

export function ImportProgress({ runner }: { runner: ImportRunner }) {
  const { phase } = runner;
  switch (phase.name) {
    case 'idle':
      return null;
    case 'scanning':
      return <Running text={scanText(phase.done, phase.total)} {...phase} runner={runner} />;
    case 'importing':
      return <Running text={progressText(phase.done, phase.total)} {...phase} runner={runner} />;
    case 'finished':
      return <Summary phase={phase} runner={runner} />;
    case 'failed':
      return (
        <HStack gap={2} vAlign="center">
          <Text>{phase.message}</Text>
          <Button label="Dismiss" size="sm" variant="ghost" onClick={runner.dismiss} />
        </HStack>
      );
  }
}

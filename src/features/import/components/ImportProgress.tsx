// Import progress and summary in the app banner (task 5.5, spec activity-import "Import
// progress and summary"): "files done of total" with Cancel, then the counts, with the
// failed files and their reasons one click away. Renders nothing while no import has run.
import { Banner } from '@astryxdesign/core/Banner';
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
    <Banner
      status="info"
      container="section"
      collapsible={false}
      title={text}
      description={
        <ProgressBar
          label={text}
          isLabelHidden
          value={done}
          max={Math.max(total, 1)}
          isIndeterminate={total === 0}
        />
      }
      endContent={<Button label="Cancel" size="sm" onClick={runner.cancel} />}
    />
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
  const title = phase.cancelled ? `Import cancelled: ${text}` : text;
  const status = hasDetails ? 'warning' : 'success';
  return (
    <>
      <Banner
        status={status}
        container="section"
        collapsible={false}
        title={title}
        endContent={
          <HStack gap={2}>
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
          </HStack>
        }
      />
      {isDetailsOpen && (
        <FailedFiles
          counts={counts}
          onClose={() => {
            setDetailsOpen(false);
          }}
        />
      )}
    </>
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
        <Banner
          status="error"
          container="section"
          collapsible={false}
          title={phase.message}
          endContent={<Button label="Dismiss" size="sm" variant="ghost" onClick={runner.dismiss} />}
        />
      );
  }
}

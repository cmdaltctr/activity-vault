// Experimental section to copy archived activity .FIT files back into GARMIN/NEWFILES.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { MultiSelector } from '@astryxdesign/core/MultiSelector';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import type { ActivityRestoreOutcome } from '../../../ipc/bindings/ActivityRestoreOutcome';
import type { Watch } from '../../../ipc/bindings/Watch';
import type { WatchProgress } from '../../../ipc/bindings/WatchProgress';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { IpcError } from '../../../ipc/invoke';
import { listActivities } from '../../../ipc/queries';
import { restoreWatchActivities } from '../../../ipc/watch-ops';
import { useWatchTarget } from '../hooks/use-watch-target';
import { restoreOptionLabel, sharedFileNote } from '../lib/restore-activities';
import { formatRestoreProgress } from '../lib/watch-progress';
import { WatchTargetSelect } from './WatchTargetSelect';

interface ActivityRestoreSectionProps {
  profileId: string;
  watches: Watch[];
  mountedWatches: WatchStatus[];
}

function ActivityRestoreResult({
  error,
  outcome,
  legsNote,
}: {
  error: string | null;
  outcome: ActivityRestoreOutcome | null;
  /** Set when several selected legs shared one file (add-multisport-activities D7). */
  legsNote: string | null;
}) {
  const ejectHint =
    outcome !== null && outcome.writtenFiles.length > 0
      ? 'Eject the watch cleanly from Finder so the watch processes GARMIN/NEWFILES.'
      : 'No new files needed copying because the selected activities are already on the watch.';
  return (
    <>
      {error !== null && <Banner status="error" collapsible={false} title={error} />}
      {outcome !== null && (
        <Banner
          status="success"
          collapsible={false}
          title={`Copied ${String(outcome.writtenFiles.length)} activity file(s) (${String(outcome.skippedAlreadyOnWatch)} skipped, already on watch)`}
          description={legsNote === null ? ejectHint : `${legsNote} ${ejectHint}`}
        />
      )}
    </>
  );
}

export function ActivityRestoreSection({
  profileId,
  watches,
  mountedWatches,
}: ActivityRestoreSectionProps) {
  const target = useWatchTarget(watches, mountedWatches);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<WatchProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ActivityRestoreOutcome | null>(null);
  const [legsNote, setLegsNote] = useState<string | null>(null);

  const activities = useQuery({
    queryKey: ['profile', profileId, 'activities', 'restore-list'],
    queryFn: () => listActivities({ sport: null, year: null, from: null, to: null }),
  });

  const options = useMemo(
    () =>
      (activities.data ?? []).map((row) => ({
        value: String(row.id),
        label: restoreOptionLabel(row),
      })),
    [activities.data],
  );

  async function handleRestore() {
    setError(null);
    setOutcome(null);
    setBusy(true);
    setProgress(null);
    const ids = selectedIds.map(Number);
    // Worked out from this selection, so a later change of selection cannot alter the result.
    setLegsNote(sharedFileNote(activities.data ?? [], ids));
    try {
      setOutcome(
        await restoreWatchActivities(target.unitId, ids, (update) => {
          setProgress(update);
        }),
      );
    } catch (err: unknown) {
      setError(err instanceof IpcError ? err.message : 'Activity restore failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const progressView = busy ? formatRestoreProgress(progress) : null;

  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Heading level={3}>Restore activities to watch</Heading>
          <Badge variant="warning" label="Experimental" />
        </HStack>
        <Text type="supporting" color="secondary">
          Copies archived activity .FIT files into GARMIN/NEWFILES. Files whose contents are already
          on the watch are skipped automatically. Choosing any leg of a multisport activity copies
          its whole file, once. Your watch may ignore files that exceed its history limit.
        </Text>
        <WatchTargetSelect target={target} />
        <MultiSelector
          label="Archived activities"
          hasSearch
          hasSelectAll
          searchPlaceholder="Filter by date or sport..."
          placeholder="Select archived activities..."
          emptyText="No archived activities in this profile."
          options={options}
          value={selectedIds}
          onChange={setSelectedIds}
        />
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label={busy ? 'Copying...' : 'Restore activities to watch'}
            isDisabled={!target.isMounted || selectedIds.length === 0 || busy}
            {...(target.isMounted ? {} : { tooltip: 'Plug in your watch' })}
            onClick={() => {
              void handleRestore();
            }}
          />
          {!target.isMounted && (
            <Text type="supporting" color="secondary">
              Plug in your watch
            </Text>
          )}
        </HStack>
        {progressView !== null && (
          <ProgressBar
            label={progressView.label}
            value={progressView.value}
            max={100}
            hasValueLabel
            isIndeterminate={progressView.isIndeterminate}
          />
        )}
        <ActivityRestoreResult error={error} outcome={outcome} legsNote={legsNote} />
      </VStack>
    </Card>
  );
}

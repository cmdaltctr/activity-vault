// Modal dialog for restoring verified system groups from a snapshot into GARMIN/NEWFILES.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { RestoreGroup } from '../../../ipc/bindings/RestoreGroup';
import type { RestoreOutcome } from '../../../ipc/bindings/RestoreOutcome';
import type { RestorePlan } from '../../../ipc/bindings/RestorePlan';
import type { SnapshotSummary } from '../../../ipc/bindings/SnapshotSummary';
import type { WatchProgress } from '../../../ipc/bindings/WatchProgress';
import { IpcError } from '../../../ipc/invoke';
import { planWatchRestore, restoreWatchSnapshot } from '../../../ipc/watch-ops';
import {
  DEFAULT_RESTORE_GROUPS,
  formatBytes,
  formatSnapshotDate,
  RESTORE_GROUP_OPTIONS,
} from '../lib/snapshot-format';
import { formatRestoreProgress } from '../lib/watch-progress';

interface RestoreDialogProps {
  unitId: number;
  watchModel: string;
  snapshot: SnapshotSummary;
  onClose: () => void;
}

function asRestoreGroups(values: string[]): RestoreGroup[] {
  const valid = new Set<RestoreGroup>(['settings', 'sports', 'locations', 'records', 'totals']);
  return values.filter((v): v is RestoreGroup => valid.has(v as RestoreGroup));
}

function PreviewBlock({
  groups,
  plan,
  planError,
  planning,
}: {
  groups: RestoreGroup[];
  plan: RestorePlan | undefined;
  planError: string | null;
  planning: boolean;
}) {
  if (groups.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        Select at least one group to preview restore files.
      </Text>
    );
  }
  if (planning) return <Spinner label="Checking snapshot and watch" />;
  if (planError !== null) {
    return <Banner status="error" collapsible={false} title={planError} />;
  }
  if (plan === undefined) return null;
  return (
    <Banner
      status="info"
      collapsible={false}
      title={`${String(plan.fileNames.length)} file(s) (${formatBytes(plan.totalBytes)}) ready for GARMIN/NEWFILES`}
      description={
        plan.fileNames.length > 0
          ? `${plan.fileNames.join(', ')}. Restoring replaces those settings once you eject the watch.`
          : 'No files for the selected groups were found in this snapshot.'
      }
    />
  );
}

function RestoreBody({
  groups,
  onGroupsChange,
  plan,
  planError,
  planning,
  restoring,
  restoreProgress,
  restoreError,
  outcome,
}: {
  groups: RestoreGroup[];
  onGroupsChange: (next: RestoreGroup[]) => void;
  plan: RestorePlan | undefined;
  planError: string | null;
  planning: boolean;
  restoring: boolean;
  restoreProgress: WatchProgress | null;
  restoreError: string | null;
  outcome: RestoreOutcome | null;
}) {
  if (outcome !== null) {
    return (
      <Banner
        status="success"
        collapsible={false}
        title={`Copied ${String(outcome.writtenFiles.length)} file(s) to GARMIN/NEWFILES`}
        description={`${outcome.writtenFiles.join(', ')}. Eject the watch cleanly from Finder so the watch imports them.`}
      />
    );
  }
  const progressView = restoring ? formatRestoreProgress(restoreProgress) : null;
  return (
    <>
      <CheckboxList
        label="What to restore"
        description="Existing files on the watch are never deleted or overwritten directly. Activity Vault writes only into GARMIN/NEWFILES."
        value={groups}
        onChange={(next) => {
          onGroupsChange(asRestoreGroups(next));
        }}
      >
        {RESTORE_GROUP_OPTIONS.map((option) => (
          <CheckboxListItem
            key={option.value}
            value={option.value}
            label={option.label}
            description={
              <Text type="supporting" color="secondary">
                {option.description}
              </Text>
            }
          />
        ))}
      </CheckboxList>
      <PreviewBlock groups={groups} plan={plan} planError={planError} planning={planning} />
      {progressView !== null && (
        <ProgressBar
          label={progressView.label}
          value={progressView.value}
          max={100}
          hasValueLabel
          isIndeterminate={progressView.isIndeterminate}
        />
      )}
      {restoreError !== null && <Banner status="error" collapsible={false} title={restoreError} />}
    </>
  );
}

export function RestoreDialog({ unitId, watchModel, snapshot, onClose }: RestoreDialogProps) {
  const [groups, setGroups] = useState<RestoreGroup[]>(DEFAULT_RESTORE_GROUPS);
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<WatchProgress | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<RestoreOutcome | null>(null);

  const planQuery = useQuery({
    queryKey: ['plan-watch-restore', unitId, snapshot.id, groups],
    queryFn: () => planWatchRestore(unitId, snapshot.id, groups),
    enabled: groups.length > 0 && outcome === null,
    retry: false,
  });

  const planError =
    planQuery.error === null
      ? null
      : planQuery.error instanceof IpcError
        ? planQuery.error.message
        : 'Could not plan watch restore.';

  async function handleRestore() {
    setRestoreError(null);
    setRestoring(true);
    setRestoreProgress(null);
    try {
      const result = await restoreWatchSnapshot(unitId, snapshot.id, groups, (progress) => {
        setRestoreProgress(progress);
      });
      setOutcome(result);
    } catch (error: unknown) {
      setRestoreError(error instanceof IpcError ? error.message : 'Restore failed.');
    } finally {
      setRestoring(false);
      setRestoreProgress(null);
    }
  }

  const canRestore =
    outcome === null &&
    !restoring &&
    !planQuery.isPending &&
    groups.length > 0 &&
    (planQuery.data?.fileNames.length ?? 0) > 0 &&
    planError === null;

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="form"
      width={520}
    >
      <Layout
        header={
          <DialogHeader
            title={`Restore to ${watchModel}`}
            subtitle={`Snapshot from ${formatSnapshotDate(snapshot.createdAt)}`}
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              <RestoreBody
                groups={groups}
                onGroupsChange={setGroups}
                plan={planQuery.data}
                planError={planError}
                planning={planQuery.isPending}
                restoring={restoring}
                restoreProgress={restoreProgress}
                restoreError={restoreError}
                outcome={outcome}
              />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label={outcome !== null ? 'Done' : 'Cancel'} onClick={onClose} />
              {outcome === null && (
                <Button
                  label={restoring ? 'Restoring...' : 'Restore to watch'}
                  variant="primary"
                  isDisabled={!canRestore}
                  onClick={() => {
                    void handleRestore();
                  }}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

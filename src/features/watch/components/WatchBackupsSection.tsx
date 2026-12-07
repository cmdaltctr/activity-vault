// Settings section for full watch snapshots, auto-backup toggle, verify, and restore.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Switch } from '@astryxdesign/core/Switch';
import { Heading, Text } from '@astryxdesign/core/Text';
import type { UseQueryResult } from '@tanstack/react-query';
import type { SVGProps } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SnapshotExportOutcome } from '../../../ipc/bindings/SnapshotExportOutcome';
import type { SnapshotSummary } from '../../../ipc/bindings/SnapshotSummary';
import type { SnapshotVerification } from '../../../ipc/bindings/SnapshotVerification';
import type { Watch } from '../../../ipc/bindings/Watch';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { useWatchBackupCard } from '../hooks/use-watch-backup';
import { formatBytes, formatSnapshotDate } from '../lib/snapshot-format';
import { formatBackupProgress } from '../lib/watch-progress';
import { ActivityRestoreSection } from './ActivityRestoreSection';
import { DeleteSnapshotDialog } from './DeleteSnapshotDialog';
import { RestoreDialog } from './RestoreDialog';
import { WatchAccessCard } from './WatchAccessCard';

function TrashIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path
        d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M6 5.5l.7 10a1.5 1.5 0 0 0 1.5 1.4h3.6a1.5 1.5 0 0 0 1.5-1.4l.7-10M8.5 9v4.5M11.5 9v4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface WatchBackupsSectionProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  watchProblem?: string | null;
  isCheckingWatches?: boolean;
  onProfileChanged: (profile: Profile) => void;
}

function VerificationBanner({
  verification,
  onDismiss,
}: {
  verification: SnapshotVerification | null;
  onDismiss: () => void;
}) {
  if (verification === null) return null;
  const isVerified = verification.status === 'verified';
  const label = formatSnapshotDate(verification.snapshotId);
  return (
    <Banner
      status={isVerified ? 'success' : 'error'}
      collapsible={false}
      isDismissable
      onDismiss={onDismiss}
      title={
        isVerified
          ? `${label}: all ${String(verification.verifiedFiles)} file(s) verified`
          : `${label}: snapshot is damaged`
      }
      description={
        isVerified
          ? 'Every checksum in SHA256SUMS matches.'
          : `Missing: ${String(verification.missingFiles.length)}, changed: ${String(verification.changedFiles.length)}, extra: ${String(verification.extraFiles.length)}.`
      }
    />
  );
}

function ExportBanner({
  exported,
  onDismiss,
}: {
  exported: SnapshotExportOutcome | null;
  onDismiss: () => void;
}) {
  if (exported === null) return null;
  return (
    <Banner
      status="success"
      collapsible={false}
      isDismissable
      onDismiss={onDismiss}
      title={`Saved ${exported.fileName}`}
      description={`${String(exported.fileCount)} files · ${formatBytes(exported.totalBytes)}`}
    />
  );
}

interface SnapshotActionProps {
  isMounted: boolean;
  verifyingId: string | null;
  downloadingId: string | null;
  deletingId: string | null;
  onVerify: (snapshotId: string) => Promise<void>;
  onDownload: (snapshotId: string) => Promise<void>;
  onRestore: (snap: SnapshotSummary) => void;
  onDelete: (snap: SnapshotSummary) => void;
}

interface SnapshotRowProps extends SnapshotActionProps {
  snap: SnapshotSummary;
}

function SnapshotRowActions({
  snap,
  isMounted,
  verifyingId,
  downloadingId,
  deletingId,
  onVerify,
  onDownload,
  onRestore,
  onDelete,
}: SnapshotRowProps) {
  const isVerified = snap.status === 'verified';
  const restoreTooltip = !isMounted
    ? { tooltip: 'Plug in your watch' }
    : isVerified
      ? {}
      : { tooltip: 'Damaged snapshots cannot be restored' };
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Button
        label={downloadingId === snap.id ? 'Saving...' : 'Download'}
        size="sm"
        isDisabled={downloadingId !== null}
        clickAction={() => onDownload(snap.id)}
      />
      <Button
        label={verifyingId === snap.id ? 'Verifying...' : 'Verify'}
        size="sm"
        isDisabled={verifyingId !== null}
        clickAction={() => onVerify(snap.id)}
      />
      <Button
        label="Restore"
        size="sm"
        isDisabled={!isMounted || !isVerified}
        {...restoreTooltip}
        onClick={() => {
          onRestore(snap);
        }}
      />
      <IconButton
        label={`Delete backup ${formatSnapshotDate(snap.createdAt)}`}
        tooltip="Delete backup"
        icon={<Icon icon={TrashIcon} color="error" />}
        variant="ghost"
        size="sm"
        isDisabled={deletingId !== null}
        onClick={() => {
          onDelete(snap);
        }}
      />
    </HStack>
  );
}

function SnapshotRow(props: SnapshotRowProps) {
  const { snap } = props;
  const isVerified = snap.status === 'verified';
  const firmwareText = snap.firmware === null ? '' : ` · fw ${snap.firmware}`;
  return (
    <Card padding={3}>
      <VStack gap={2}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <VStack gap={1}>
            <HStack gap={2} vAlign="center">
              <Text type="label" weight="semibold" hasTabularNumbers>
                {formatSnapshotDate(snap.createdAt)}
              </Text>
              <StatusDot
                variant={isVerified ? 'success' : 'error'}
                label={isVerified ? 'Verified' : 'Damaged'}
              />
              <Text type="supporting" color="secondary">
                {isVerified ? 'Verified' : 'Damaged'}
              </Text>
            </HStack>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {`${String(snap.fileCount)} files · ${formatBytes(snap.totalBytes)}${firmwareText}`}
            </Text>
          </VStack>
          <SnapshotRowActions {...props} />
        </HStack>
        {snap.changedDuringBackup.length > 0 && (
          <Text type="supporting" color="secondary">
            {`Rewritten by the watch while copying: ${snap.changedDuringBackup.join(', ')}`}
          </Text>
        )}
      </VStack>
    </Card>
  );
}

interface WatchSnapshotsListProps extends SnapshotActionProps {
  snapshots: UseQueryResult<SnapshotSummary[]>;
}

function WatchSnapshotsList({ snapshots, ...actions }: WatchSnapshotsListProps) {
  if (snapshots.isLoading) return <Spinner label="Loading snapshots" />;
  if (snapshots.error !== null) {
    return (
      <Banner
        status="error"
        collapsible={false}
        title={
          snapshots.error instanceof Error ? snapshots.error.message : 'Could not load snapshots.'
        }
      />
    );
  }
  if (!snapshots.data || snapshots.data.length === 0) {
    return (
      <Text type="supporting" color="secondary">
        No snapshots saved for this watch yet.
      </Text>
    );
  }
  return (
    <VStack gap={2}>
      {snapshots.data.map((snap) => (
        <SnapshotRow key={snap.id} snap={snap} {...actions} />
      ))}
    </VStack>
  );
}

function WatchConnectionBadge({
  isMounted,
  isChecking,
}: {
  isMounted: boolean;
  isChecking: boolean;
}) {
  if (isChecking && !isMounted) {
    return (
      <HStack gap={2} vAlign="center">
        <Spinner label="Connecting..." />
        <Text type="supporting" color="secondary">
          Connecting...
        </Text>
      </HStack>
    );
  }
  const statusText = isMounted ? 'Connected' : 'Not plugged in';
  return (
    <HStack gap={2} vAlign="center">
      <StatusDot variant={isMounted ? 'success' : 'neutral'} label={statusText} />
      <Text type="supporting" color="secondary">
        {statusText}
      </Text>
    </HStack>
  );
}

function WatchBackupDialogs({
  watch,
  restoreTarget,
  deleteTarget,
  onCloseRestore,
  onCancelDelete,
  onConfirmDelete,
}: {
  watch: Watch;
  restoreTarget: SnapshotSummary | null;
  deleteTarget: SnapshotSummary | null;
  onCloseRestore: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: (snapshotId: string) => Promise<void>;
}) {
  return (
    <>
      {restoreTarget !== null && (
        <RestoreDialog
          unitId={watch.unitId}
          watchModel={watch.model}
          snapshot={restoreTarget}
          onClose={onCloseRestore}
        />
      )}
      {deleteTarget !== null && (
        <DeleteSnapshotDialog
          watchModel={watch.model}
          snapshot={deleteTarget}
          onCancel={onCancelDelete}
          onConfirm={() => onConfirmDelete(deleteTarget.id)}
        />
      )}
    </>
  );
}

function WatchBackupCard({
  profileId,
  watch,
  isMounted,
  isChecking,
  onProfileChanged,
}: {
  profileId: string;
  watch: Watch;
  isMounted: boolean;
  isChecking: boolean;
  onProfileChanged: (profile: Profile) => void;
}) {
  const card = useWatchBackupCard(profileId, watch.unitId, onProfileChanged);
  const hintText = isChecking ? 'Checking watch connection...' : 'Plug in your watch';
  const progress = card.taking ? formatBackupProgress(card.backupProgress) : null;

  return (
    <Card variant="muted" padding={4}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <VStack gap={1}>
            <Heading level={3}>{watch.model}</Heading>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {`Unit ${String(watch.unitId)}`}
            </Text>
          </VStack>
          <WatchConnectionBadge isMounted={isMounted} isChecking={isChecking} />
        </HStack>
        <Switch
          label="Back up when plugged in"
          description="Takes at most one verified full snapshot per day when this watch mounts."
          value={watch.autoBackup}
          isLoading={card.toggling}
          onChange={(checked) => {
            void card.toggleAutoBackup(checked);
          }}
        />
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label={card.taking ? 'Backing up watch...' : 'Back up watch'}
            variant="primary"
            isDisabled={!isMounted || card.taking}
            {...(isMounted ? {} : { tooltip: hintText })}
            onClick={() => {
              void card.takeNow();
            }}
          />
          {!isMounted && (
            <Text type="supporting" color="secondary">
              {hintText}
            </Text>
          )}
        </HStack>
        {progress !== null && (
          <ProgressBar
            label={progress.label}
            value={progress.value}
            max={100}
            hasValueLabel
            isIndeterminate={progress.isIndeterminate}
          />
        )}
        {card.problem !== null && (
          <Banner status="error" collapsible={false} title={card.problem} />
        )}
        <VerificationBanner verification={card.verification} onDismiss={card.dismissVerification} />
        <ExportBanner exported={card.exported} onDismiss={card.dismissExported} />
        <WatchSnapshotsList
          snapshots={card.snapshots}
          isMounted={isMounted}
          verifyingId={card.verifyingId}
          downloadingId={card.downloadingId}
          deletingId={card.deletingId}
          onVerify={card.verify}
          onDownload={card.download}
          onRestore={card.setRestoreTarget}
          onDelete={card.setDeleteTarget}
        />
      </VStack>
      <WatchBackupDialogs
        watch={watch}
        restoreTarget={card.restoreTarget}
        deleteTarget={card.deleteTarget}
        onCloseRestore={() => {
          card.setRestoreTarget(null);
        }}
        onCancelDelete={() => {
          card.setDeleteTarget(null);
        }}
        onConfirmDelete={card.remove}
      />
    </Card>
  );
}

export function WatchBackupsSection({
  profile,
  mountedWatches,
  watchProblem = null,
  isCheckingWatches = false,
  onProfileChanged,
}: WatchBackupsSectionProps) {
  return (
    <VStack gap={4}>
      {watchProblem !== null && <Banner status="error" collapsible={false} title={watchProblem} />}
      <WatchAccessCard watchProblem={watchProblem} />
      {profile.watches.length === 0 ? (
        <Text type="supporting" color="secondary">
          Link a Garmin watch during import to back up and restore its files.
        </Text>
      ) : (
        <>
          {profile.watches.map((watch) => (
            <WatchBackupCard
              key={watch.unitId}
              profileId={profile.id}
              watch={watch}
              isMounted={mountedWatches.some((m) => m.unitId === watch.unitId)}
              isChecking={isCheckingWatches}
              onProfileChanged={onProfileChanged}
            />
          ))}
          <ActivityRestoreSection
            profileId={profile.id}
            watches={profile.watches}
            mountedWatches={mountedWatches}
          />
        </>
      )}
    </VStack>
  );
}

// Settings section for opt-in iCloud Drive archive and watch-backup sync (ADR-012).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { IcloudSyncOutcome } from '../../../ipc/bindings/IcloudSyncOutcome';
import type { IcloudSyncStatus } from '../../../ipc/bindings/IcloudSyncStatus';
import { useIcloudSync } from '../hooks/use-icloud-sync';

interface IcloudSyncSectionProps {
  profileId: string;
}

function countPart(n: number, singular: string, plural: string): string {
  return `${String(n)} ${n === 1 ? singular : plural}`;
}

function outcomeSummary(outcome: IcloudSyncOutcome): string {
  const pushed = outcome.profilesPushed + outcome.archivesPushed + outcome.snapshotsPushed;
  const pulled = outcome.profilesPulled + outcome.archivesPulled + outcome.snapshotsPulled;
  if (pushed === 0 && pulled === 0) {
    return 'Everything is already up to date in iCloud Drive.';
  }
  const bits: string[] = [];
  if (pushed > 0) {
    bits.push(
      `Uploaded ${countPart(outcome.profilesPushed, 'profile', 'profiles')}, ${countPart(outcome.archivesPushed, 'activity file', 'activity files')}, ${countPart(outcome.snapshotsPushed, 'watch backup', 'watch backups')}`,
    );
  }
  if (pulled > 0) {
    bits.push(
      `Downloaded ${countPart(outcome.profilesPulled, 'profile', 'profiles')}, ${countPart(outcome.archivesPulled, 'activity file', 'activity files')}, ${countPart(outcome.snapshotsPulled, 'watch backup', 'watch backups')}`,
    );
  }
  return `${bits.join('. ')}.`;
}

function IcloudStatusHeader({ available }: { available: boolean }) {
  const label = available ? 'Available' : 'Not available';
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <Heading level={3}>iCloud Drive / Activity Vault</Heading>
      <HStack gap={2} vAlign="center">
        <StatusDot variant={available ? 'success' : 'neutral'} label={label} />
        <Text type="supporting" color="secondary">
          {label}
        </Text>
      </HStack>
    </HStack>
  );
}

function IcloudOutcomeBanner({
  outcome,
  profileId,
  onDismiss,
}: {
  outcome: IcloudSyncOutcome | null;
  profileId: string;
  onDismiss: () => void;
}) {
  if (outcome === null) return null;
  const needsRebuild = outcome.profilesNeedingRebuild.includes(profileId);
  return (
    <Banner
      status="success"
      collapsible={false}
      isDismissable
      onDismiss={onDismiss}
      title={outcomeSummary(outcome)}
      {...(needsRebuild
        ? {
            description:
              "New activities were pulled into this profile's archive. Run Rebuild database below to load them.",
          }
        : {})}
    />
  );
}

function IcloudSyncCard({
  data,
  profileId,
  syncing,
  outcome,
  errorText,
  onSync,
  onOpenFolder,
  onDismissOutcome,
}: {
  data: IcloudSyncStatus;
  profileId: string;
  syncing: boolean;
  outcome: IcloudSyncOutcome | null;
  errorText: string | null;
  onSync: () => Promise<void>;
  onOpenFolder: () => Promise<void>;
  onDismissOutcome: () => void;
}) {
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <IcloudStatusHeader available={data.available} />
        <Text type="supporting" color="secondary">
          {data.available
            ? 'Copies profiles, original .FIT archive files and verified watch backups to your iCloud Drive / Activity Vault folder. Live databases stay on each Mac and rebuild cleanly from the archive.'
            : 'Sign in to iCloud Drive in macOS System Settings to sync profiles, original .FIT files and watch backups across Macs.'}
        </Text>
        {data.hasBackupFolder && (
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`${countPart(data.remoteProfiles, 'profile', 'profiles')} · ${countPart(data.remoteArchiveFiles, 'activity file', 'activity files')} · ${countPart(data.remoteSnapshots, 'watch backup', 'watch backups')} in iCloud`}
          </Text>
        )}
        <HStack gap={2} wrap="wrap">
          <Button
            label={syncing ? 'Syncing...' : 'Sync with iCloud'}
            variant="primary"
            size="sm"
            isDisabled={!data.available || syncing}
            {...(data.available ? {} : { tooltip: 'Enable iCloud Drive in System Settings' })}
            clickAction={onSync}
          />
          {data.hasBackupFolder && (
            <Button
              label="Open in Finder"
              variant="secondary"
              size="sm"
              clickAction={onOpenFolder}
            />
          )}
        </HStack>
        <IcloudOutcomeBanner outcome={outcome} profileId={profileId} onDismiss={onDismissOutcome} />
        {errorText !== null && <Banner status="error" collapsible={false} title={errorText} />}
      </VStack>
    </Card>
  );
}

export function IcloudSyncSection({ profileId }: IcloudSyncSectionProps) {
  const icloud = useIcloudSync();
  if (icloud.status.isLoading) return <Spinner label="Checking iCloud Drive..." />;
  if (icloud.status.error !== null) {
    const message =
      icloud.status.error instanceof Error
        ? icloud.status.error.message
        : 'Could not check iCloud Drive.';
    return <Banner status="error" collapsible={false} title={message} />;
  }
  if (!icloud.status.data) return null;

  return (
    <IcloudSyncCard
      data={icloud.status.data}
      profileId={profileId}
      syncing={icloud.syncing}
      outcome={icloud.outcome}
      errorText={icloud.errorText}
      onSync={icloud.syncNow}
      onOpenFolder={icloud.openFolder}
      onDismissOutcome={icloud.dismissOutcome}
    />
  );
}

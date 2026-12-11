// Settings section for automatic-by-default iCloud Drive backup sync (ADR-016).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Switch } from '@astryxdesign/core/Switch';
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

function statusBadge(data: IcloudSyncStatus): { label: string; variant: 'success' | 'neutral' } {
  if (!data.available) return { label: 'Not available', variant: 'neutral' };
  if (!data.enabled) return { label: 'Disabled', variant: 'neutral' };
  if (data.autoSync) return { label: 'Auto-sync on', variant: 'success' };
  return { label: 'Manual sync', variant: 'success' };
}

function IcloudStatusHeader({ data }: { data: IcloudSyncStatus }) {
  const badge = statusBadge(data);
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <Heading level={3}>iCloud Drive / Activity Vault</Heading>
      <HStack gap={2} vAlign="center">
        <StatusDot variant={badge.variant} label={badge.label} />
        <Text type="supporting" color="secondary">
          {badge.label}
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

function IcloudSyncActions({
  data,
  syncing,
  onSync,
  onOpenFolder,
}: {
  data: IcloudSyncStatus;
  syncing: boolean;
  onSync: () => Promise<void>;
  onOpenFolder: () => Promise<void>;
}) {
  const canSync = data.available && data.enabled;
  const disabledReason = !data.available
    ? 'Enable iCloud Drive in System Settings'
    : 'Turn on iCloud Drive sync above first';
  return (
    <HStack gap={2} wrap="wrap">
      <Button
        label={syncing ? 'Syncing...' : 'Sync now'}
        variant="primary"
        size="sm"
        isDisabled={!canSync || syncing}
        {...(canSync ? {} : { tooltip: disabledReason })}
        clickAction={onSync}
      />
      {data.hasBackupFolder && (
        <Button label="Open in Finder" variant="secondary" size="sm" clickAction={onOpenFolder} />
      )}
    </HStack>
  );
}

interface IcloudSyncCardProps {
  data: IcloudSyncStatus;
  profileId: string;
  saving: boolean;
  syncing: boolean;
  outcome: IcloudSyncOutcome | null;
  errorText: string | null;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onToggleAutoSync: (autoSync: boolean) => Promise<void>;
  onSync: () => Promise<void>;
  onOpenFolder: () => Promise<void>;
  onDismissOutcome: () => void;
}

function IcloudSyncCard({
  data,
  profileId,
  saving,
  syncing,
  outcome,
  errorText,
  onToggleEnabled,
  onToggleAutoSync,
  onSync,
  onOpenFolder,
  onDismissOutcome,
}: IcloudSyncCardProps) {
  const canSync = data.available && data.enabled;

  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <IcloudStatusHeader data={data} />
        {!data.available && (
          <Text type="supporting" color="secondary">
            Sign in to iCloud Drive in macOS System Settings to back up profiles, original .FIT
            files and watch snapshots across Macs.
          </Text>
        )}
        <Switch
          label="Enable iCloud Drive sync"
          description="Automatically creates iCloud Drive / Activity Vault and copies profiles, original .FIT and Garmin Connect JSON files, and verified watch backups. Live databases stay on this Mac."
          value={data.enabled}
          isLoading={saving}
          onChange={(checked) => {
            void onToggleEnabled(checked);
          }}
        />
        <Switch
          label="Auto-sync"
          description="Sync automatically on launch and after imports or watch backups. Turn off to sync only when you click Sync now."
          value={data.autoSync}
          isDisabled={!canSync}
          isLoading={saving}
          onChange={(checked) => {
            void onToggleAutoSync(checked);
          }}
        />
        {data.hasBackupFolder && (
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`${countPart(data.remoteProfiles, 'profile', 'profiles')} · ${countPart(data.remoteArchiveFiles, 'activity file', 'activity files')} · ${countPart(data.remoteSnapshots, 'watch backup', 'watch backups')} in iCloud`}
          </Text>
        )}
        <IcloudSyncActions
          data={data}
          syncing={syncing}
          onSync={onSync}
          onOpenFolder={onOpenFolder}
        />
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
  const data = icloud.status.data;
  if (!data) return null;

  return (
    <IcloudSyncCard
      data={data}
      profileId={profileId}
      saving={icloud.saving}
      syncing={icloud.syncing}
      outcome={icloud.outcome}
      errorText={icloud.errorText}
      onToggleEnabled={(enabled) => icloud.updateSettings(enabled, data.autoSync)}
      onToggleAutoSync={(autoSync) => icloud.updateSettings(data.enabled, autoSync)}
      onSync={icloud.syncNow}
      onOpenFolder={icloud.openFolder}
      onDismissOutcome={icloud.dismissOutcome}
    />
  );
}

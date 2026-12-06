// The Settings view (task 7.4): macOS System Settings grouped sections inside a 760px
// reading column, each group with a heading, supporting note, and elevated Card.
import { Card } from '@astryxdesign/core/Card';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import type { ReactNode } from 'react';

interface SettingsPageProps {
  /** Global theme and map style preference (not scoped to one profile). */
  appearance?: ReactNode;
  /** Shared offline map packs across all profiles (ADR-013). */
  offlineMaps?: ReactNode;
  /** Slot (watch-backup): full snapshots, restore and experimental activity restore. */
  watchBackups?: ReactNode;
  /** Slot (ADR-012): opt-in iCloud Drive archive and watch-backup sync. */
  icloudSync?: ReactNode;
  /** Slot (task 11.1): the installed version, update check and "Update and restart". */
  updates?: ReactNode;
  /** Slot (task 5.8, rebuild runner): the "Rebuild database" control and its progress. */
  rebuild?: ReactNode;
  /** Slot (task 10.4): the agent access level for this profile. */
  agentAccess?: ReactNode;
}

function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <VStack gap={3}>
      <VStack gap={1}>
        <Heading level={2}>{title}</Heading>
        <Text type="supporting" color="secondary">
          {description}
        </Text>
      </VStack>
      <Card elevation="low" padding={5}>
        {children}
      </Card>
    </VStack>
  );
}

export function SettingsPage({
  appearance,
  offlineMaps,
  watchBackups,
  icloudSync,
  updates,
  rebuild,
  agentAccess,
}: SettingsPageProps) {
  return (
    <Layout
      height="fill"
      contentWidth={760}
      header={
        <LayoutHeader hasDivider padding={5}>
          <Heading level={1}>Settings</Heading>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={6}>
            <SettingsSection
              title="Appearance"
              description="Applies across all profiles on this Mac."
            >
              {appearance}
            </SettingsSection>
            <SettingsSection
              title="Offline maps"
              description="Download cities and regions to view roads, water and labels with Wi-Fi turned off. Saved maps are shared across all profiles."
            >
              {offlineMaps}
            </SettingsSection>
            <SettingsSection
              title="Watch backups"
              description="Full verified snapshots of your Garmin watch, plus restore into GARMIN/NEWFILES."
            >
              {watchBackups}
            </SettingsSection>
            <SettingsSection
              title="iCloud Drive backup"
              description="Sync profiles, original .FIT archives and watch backups across Macs through your own iCloud Drive folder."
            >
              {icloudSync}
            </SettingsSection>
            <SettingsSection
              title="Updates"
              description="Activity Vault looks for a new version on GitHub when it starts. Updates never change your profiles, databases or original files."
            >
              {updates}
            </SettingsSection>
            <SettingsSection
              title="Database rebuild"
              description="Builds this profile's database again from its original files. Use it when the app asks for it, or when the list looks wrong. The original files do not change."
            >
              {rebuild}
            </SettingsSection>
            <SettingsSection
              title="AI integration"
              description="Allow local AI clients to read this profile through MCP. Off unless you turn it on."
            >
              {agentAccess}
            </SettingsSection>
          </VStack>
        </LayoutContent>
      }
    />
  );
}

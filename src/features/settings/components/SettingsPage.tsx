// The Settings view (task 7.4): tabbed sections that wrap onto the next line on narrow
// windows so the page stays compact instead of scrolling across all seven sections.
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useId, useState, type ReactNode } from 'react';

interface SettingsPageProps {
  /** Global theme and map style preference (not scoped to one profile). */
  appearance?: ReactNode;
  /** Shared offline map packs across all profiles (ADR-013). */
  offlineMaps?: ReactNode;
  /** Slot (watch-backup): full snapshots, restore and experimental activity restore. */
  watchBackups?: ReactNode;
  /** Slot (ADR-016): automatic-by-default iCloud Drive archive and watch-backup sync. */
  icloudSync?: ReactNode;
  /** Slot: import a full Garmin Connect data export folder or .zip with progress bar. */
  garminConnect?: ReactNode;
  /** Slot (task 11.1): the installed version, update check and "Update and restart". */
  updates?: ReactNode;
  /** Slot (task 5.8, rebuild runner): the "Rebuild database" control and its progress. */
  rebuild?: ReactNode;
  /** Slot (task 10.4): the agent access level for this profile. */
  agentAccess?: ReactNode;
  /** Slot (ADR-015): privacy-safe diagnostic log viewer. */
  logs?: ReactNode;
}

type SettingsTabId =
  | 'appearance'
  | 'offlineMaps'
  | 'watchBackups'
  | 'icloudSync'
  | 'garminConnect'
  | 'rebuild'
  | 'agentAccess'
  | 'updates'
  | 'logs';

interface SettingsTabDef {
  id: SettingsTabId;
  tabLabel: string;
  title: string;
  description: string;
  content: ReactNode;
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
  garminConnect,
  updates,
  rebuild,
  agentAccess,
  logs,
}: SettingsPageProps) {
  const panelId = useId();
  const [activeTab, setActiveTab] = useState<SettingsTabId>('appearance');

  const tabs: SettingsTabDef[] = [
    {
      id: 'appearance',
      tabLabel: 'Appearance',
      title: 'Appearance',
      description: 'Applies across all profiles on this Mac.',
      content: appearance,
    },
    {
      id: 'offlineMaps',
      tabLabel: 'Offline maps',
      title: 'Offline maps',
      description:
        'Download cities and regions to view roads, water and labels with Wi-Fi turned off. Saved maps are shared across all profiles.',
      content: offlineMaps,
    },
    {
      id: 'watchBackups',
      tabLabel: 'Watch backups',
      title: 'Watch backups',
      description:
        'Full verified snapshots of your Garmin watch, plus restore into GARMIN/NEWFILES.',
      content: watchBackups,
    },
    {
      id: 'icloudSync',
      tabLabel: 'iCloud Drive',
      title: 'iCloud Drive backup',
      description:
        'Sync profiles, original .FIT archives and watch backups across Macs through your own iCloud Drive folder.',
      content: icloudSync,
    },
    {
      id: 'garminConnect',
      tabLabel: 'Garmin Connect',
      title: 'Garmin Connect import',
      description:
        'Choose your downloaded Garmin Connect data folder or .zip in Finder to import all historical .FIT activities and 24/7 monitoring data into this profile.',
      content: garminConnect,
    },
    {
      id: 'rebuild',
      tabLabel: 'Database rebuild',
      title: 'Database rebuild',
      description:
        "Builds this profile's database again from its original files. Use it when the app asks for it, or when the list looks wrong. The original files do not change.",
      content: rebuild,
    },
    {
      id: 'agentAccess',
      tabLabel: 'AI integration',
      title: 'AI integration',
      description:
        'Allow local AI clients to read this profile through MCP. Off unless you turn it on.',
      content: agentAccess,
    },
    {
      id: 'updates',
      tabLabel: 'Updates',
      title: 'Updates',
      description:
        'Activity Vault looks for a new version on GitHub when it starts. Updates never change your profiles, databases or original files.',
      content: updates,
    },
    {
      id: 'logs',
      tabLabel: 'Logs',
      title: 'Diagnostic logs',
      description:
        'Privacy-safe operational events from the app, imports, rebuilds and watch operations. Also readable via MCP get_app_logs for troubleshooting.',
      content: logs,
    },
  ];

  const current = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  return (
    <Layout
      height="fill"
      contentWidth={820}
      header={
        <LayoutHeader hasDivider padding={5}>
          <Heading level={1}>Settings</Heading>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            <VStack gap={3}>
              <HStack role="tablist" aria-label="Settings sections" gap={2} wrap="wrap">
                {tabs.map((tab) => {
                  const isSelected = tab.id === activeTab;
                  return (
                    <Button
                      key={tab.id}
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls={panelId}
                      label={tab.tabLabel}
                      size="sm"
                      variant={isSelected ? 'primary' : 'secondary'}
                      onClick={() => {
                        setActiveTab(tab.id);
                      }}
                    />
                  );
                })}
              </HStack>
              <Divider />
            </VStack>
            {current !== undefined && (
              <VStack id={panelId} role="tabpanel" gap={3}>
                <SettingsSection title={current.title} description={current.description}>
                  {current.content}
                </SettingsSection>
              </VStack>
            )}
          </VStack>
        </LayoutContent>
      }
    />
  );
}

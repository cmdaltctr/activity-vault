// The Settings view (task 7.4). Built from the Astryx `settings` template: a header, then
// one row per section with its heading and description on the left and its controls on
// the right. The template's side navigation is left out: three sections fit on one page.
// Each section's controls are a slot that later tasks fill.
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import type { ReactNode } from 'react';

interface SettingsPageProps {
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
    <Grid columns={{ minWidth: 320, max: 3 }} gap={10}>
      <VStack gap={1}>
        <Heading level={3} accessibilityLevel={2}>
          {title}
        </Heading>
        <Text type="supporting" color="secondary">
          {description}
        </Text>
      </VStack>
      <VStack gap={4}>{children}</VStack>
    </Grid>
  );
}

export function SettingsPage({ updates, rebuild, agentAccess }: SettingsPageProps) {
  return (
    <Layout
      height="fill"
      contentWidth={1440}
      header={
        <LayoutHeader hasDivider>
          <Heading level={1}>Settings</Heading>
        </LayoutHeader>
      }
      content={
        <LayoutContent role="main" padding={4}>
          <VStack gap={4}>
            <SettingsSection
              title="Updates"
              description="Activity Vault looks for a new version on GitHub when it starts. Updates never change your profiles, databases or original files."
            >
              {updates}
            </SettingsSection>
            <Divider />
            <SettingsSection
              title="Database rebuild"
              description="Builds this profile's database again from its original files. Use it when the app asks for it, or when the list looks wrong. The original files do not change."
            >
              {rebuild}
            </SettingsSection>
            <Divider />
            <SettingsSection
              title="Agent access"
              description="What an AI agent can read from this profile through MCP. Off unless you turn it on."
            >
              {agentAccess}
            </SettingsSection>
          </VStack>
        </LayoutContent>
      }
    />
  );
}

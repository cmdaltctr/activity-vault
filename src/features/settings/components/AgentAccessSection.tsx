// The agent access section of Settings (task 10.4, spec agent-access "Access level per
// profile" and "Connection instructions"): the level, the privacy note, and the setup
// text for Claude Code and Claude Desktop with the app's real, quoted path.
import { Banner } from '@astryxdesign/core/Banner';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { VStack } from '@astryxdesign/core/Layout';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { Profile } from '../../../ipc/bindings/Profile';
import { useAppInfo } from '../../updates/hooks/use-app-info';
import { useAgentAccess } from '../hooks/use-agent-access';
import { claudeCodeCommand, claudeDesktopEntry } from '../lib/mcp-setup';

interface AgentAccessSectionProps {
  profile: Profile;
  /** Receives the saved profile, so the shell shows the new level. */
  onChanged: (profile: Profile) => void;
}

function SetupText({ executablePath }: { executablePath: string }) {
  return (
    <VStack gap={3}>
      <Heading level={4} accessibilityLevel={3}>
        Connect Claude Code
      </Heading>
      <Text type="supporting" color="secondary">
        Run this once in Terminal.
      </Text>
      <CodeBlock code={claudeCodeCommand(executablePath)} language="bash" isWrapped width="100%" />
      <Heading level={4} accessibilityLevel={3}>
        Connect Claude Desktop
      </Heading>
      <Text type="supporting" color="secondary">
        Add this entry to Claude Desktop’s claude_desktop_config.json, then restart Claude Desktop.
      </Text>
      <CodeBlock code={claudeDesktopEntry(executablePath)} language="json" width="100%" />
    </VStack>
  );
}

export function AgentAccessSection({ profile, onChanged }: AgentAccessSectionProps) {
  const access = useAgentAccess(profile, onChanged);
  const info = useAppInfo();
  return (
    <VStack gap={4}>
      <RadioList
        label="Agent access"
        isLabelHidden
        value={access.level}
        onChange={access.choose}
        {...(access.problem === null ? {} : { status: { type: 'error', message: access.problem } })}
      >
        <RadioListItem value="off" label="Off" description="No agent can read this profile." />
        <RadioListItem
          value="stats"
          label="Stats only"
          description="Activities, laps, totals and charts. No GPS positions or routes."
        />
        <RadioListItem
          value="stats_routes"
          label="Stats and routes"
          description="Everything in Stats only, plus GPS positions and routes."
        />
      </RadioList>
      <Banner
        status="info"
        collapsible={false}
        title="Shared data leaves this Mac through the AI client"
        description="Whatever an agent reads from this profile is sent to the company that runs its AI model (for example, Anthropic for Claude). Routes show where you live and move."
      />
      {info.data && <SetupText executablePath={info.data.executablePath} />}
      {info.isError && <Text>{info.error.message}</Text>}
    </VStack>
  );
}

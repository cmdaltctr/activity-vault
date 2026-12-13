// The AI integration section of Settings (task 10.4, spec agent-access "Access level
// per profile" and "Connection instructions"): an enable toggle that hides MCP setup
// until turned on, permission levels, privacy notice, and tabbed client setup.
import { Banner } from '@astryxdesign/core/Banner';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { VStack } from '@astryxdesign/core/Layout';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { useId, useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import { PillTabs } from '../../../shared/ui/PillTabs';
import { useAppInfo } from '../../updates/hooks/use-app-info';
import { useAgentAccess } from '../hooks/use-agent-access';
import { claudeCodeCommand, claudeDesktopEntry, openCodeEntry } from '../lib/mcp-setup';

interface AgentAccessSectionProps {
  profile: Profile;
  /** Receives the saved profile, so the shell shows the new level. */
  onChanged: (profile: Profile) => void;
}

type SetupClientTab = 'opencode' | 'claude-code' | 'others';

const SETUP_TABS = [
  { id: 'opencode', label: 'OpenCode' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'others', label: 'Others' },
] as const satisfies readonly { id: SetupClientTab; label: string }[];

function SetupTabPanel({ tab, executablePath }: { tab: SetupClientTab; executablePath: string }) {
  switch (tab) {
    case 'opencode':
      return (
        <VStack gap={2}>
          <Text type="supporting" color="secondary">
            Add this entry to opencode.json or opencode.jsonc.
          </Text>
          <CodeBlock code={openCodeEntry(executablePath)} language="json" width="100%" />
        </VStack>
      );
    case 'claude-code':
      return (
        <VStack gap={2}>
          <Text type="supporting" color="secondary">
            Run this once in Terminal.
          </Text>
          <CodeBlock
            code={claudeCodeCommand(executablePath)}
            language="bash"
            isWrapped
            width="100%"
          />
        </VStack>
      );
    case 'others':
      return (
        <VStack gap={2}>
          <Text type="supporting" color="secondary">
            Standard stdio MCP entry for Antigravity (AGY), Claude Desktop, Cursor and other MCP
            clients.
          </Text>
          <CodeBlock code={claudeDesktopEntry(executablePath)} language="json" width="100%" />
        </VStack>
      );
  }
}

function SetupTabs({ executablePath }: { executablePath: string }) {
  const [tab, setTab] = useState<SetupClientTab>('opencode');
  const panelId = useId();
  return (
    <VStack gap={3}>
      <PillTabs
        label="MCP client setup"
        tabs={SETUP_TABS}
        value={tab}
        onChange={setTab}
        panelId={panelId}
        hasDivider={false}
      />
      <VStack id={panelId} role="tabpanel">
        <SetupTabPanel tab={tab} executablePath={executablePath} />
      </VStack>
    </VStack>
  );
}

export function AgentAccessSection({ profile, onChanged }: AgentAccessSectionProps) {
  const access = useAgentAccess(profile, onChanged);
  const info = useAppInfo();
  const isEnabled = access.level !== 'off';

  return (
    <VStack gap={4}>
      <Switch
        label="Enable AI integration"
        description="Off unless turned on for this profile."
        value={isEnabled}
        onChange={(checked) => {
          access.choose(checked ? 'stats' : 'off');
        }}
        {...(access.problem === null ? {} : { status: { type: 'error', message: access.problem } })}
      />
      {isEnabled && (
        <>
          <RadioList label="What AI tools can read" value={access.level} onChange={access.choose}>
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
          <Switch
            label="Allow AI tools to manage workouts and calendar"
            description="Lets AI tools create, edit, delete and schedule workouts in this profile's training calendar. Activities, archives and watches stay read-only."
            value={access.canWriteWorkouts}
            onChange={access.setWriteWorkouts}
            {...(access.writeProblem === null
              ? {}
              : { status: { type: 'error', message: access.writeProblem } })}
          />
          <Switch
            label="Allow AI tools to plan and save routes"
            description="Lets AI tools search places, plan routes and save or delete routes they created. Planning sends only the requested waypoints to FOSSGIS Valhalla and place names to Photon. Agents can never change GPX or activity routes."
            value={access.canWriteRoutes}
            onChange={access.setWriteRoutes}
            {...(access.routeWriteProblem === null
              ? {}
              : { status: { type: 'error', message: access.routeWriteProblem } })}
          />
          <Banner
            status="info"
            collapsible={false}
            title="Shared data leaves this Mac through the AI client"
            description="Whatever an agent reads from this profile is sent to the company that runs its AI model (for example, Anthropic for Claude). Routes show where you live and move."
          />
          {info.data && <SetupTabs executablePath={info.data.executablePath} />}
          {info.isError && <Text>{info.error.message}</Text>}
        </>
      )}
    </VStack>
  );
}

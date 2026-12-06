// The agent access level of the open profile (task 10.4, spec agent-access "Access level
// per profile"). The MCP server reads the level on every tool call, so a saved change
// applies at once.
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { AgentAccess } from '../../../ipc/bindings/AgentAccess';
import type { Profile } from '../../../ipc/bindings/Profile';
import { setAgentAccess } from '../../../ipc/profiles';
import { PROFILES_KEY } from '../../profiles/hooks/use-profiles';
import { isAgentAccess } from '../lib/mcp-setup';

export interface AgentAccessControl {
  /** The level to show: the one being saved, else the last one saved, else the stored one. */
  level: AgentAccess;
  /** Saves a level picked in the radio list. */
  choose: (value: string) => void;
  /** Why the last save failed, or `null`. */
  problem: string | null;
}

export function useAgentAccess(
  profile: Profile,
  onChanged: (profile: Profile) => void,
): AgentAccessControl {
  const queryClient = useQueryClient();
  const saving = useMutation({
    mutationFn: (level: AgentAccess) => setAgentAccess(profile.id, level),
    onSuccess: async (saved) => {
      onChanged(saved);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    },
  });
  return {
    level: saving.isPending ? saving.variables : (saving.data?.agentAccess ?? profile.agentAccess),
    choose: (value) => {
      if (isAgentAccess(value)) saving.mutate(value);
    },
    problem: saving.error?.message ?? null,
  };
}

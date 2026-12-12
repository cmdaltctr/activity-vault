// The agent access level of the open profile (task 10.4, spec agent-access "Access level
// per profile"). The MCP server reads the level on every tool call, so a saved change
// applies at once.
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { AgentAccess } from '../../../ipc/bindings/AgentAccess';
import type { Profile } from '../../../ipc/bindings/Profile';
import { setAgentAccess, setAgentWriteWorkouts } from '../../../ipc/profiles';
import { PROFILES_KEY } from '../../profiles/hooks/use-profiles';
import { isAgentAccess } from '../lib/mcp-setup';

export interface AgentAccessControl {
  /** The level to show: the one being saved, else the last one saved, else the stored one. */
  level: AgentAccess;
  /** Saves a level picked in the radio list. */
  choose: (value: string) => void;
  /** Why the last save failed, or `null`. */
  problem: string | null;
  /** Whether AI workout and calendar writes are enabled for this profile. */
  canWriteWorkouts: boolean;
  /** Enables or disables AI workout and calendar writes. */
  setWriteWorkouts: (enabled: boolean) => void;
  /** Why the last workout-write save failed, or `null`. */
  writeProblem: string | null;
}

export function useAgentAccess(
  profile: Profile,
  onChanged: (profile: Profile) => void,
): AgentAccessControl {
  const queryClient = useQueryClient();
  const saving = useMutation({
    mutationFn: ({ id, level }: { id: string; level: AgentAccess }) => setAgentAccess(id, level),
    onSuccess: async (saved) => {
      onChanged(saved);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    },
  });
  const savingWrite = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      setAgentWriteWorkouts(id, enabled),
    onSuccess: async (saved) => {
      onChanged(saved);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    },
  });
  const sameAccessProfile = saving.variables?.id === profile.id;
  const sameWriteProfile = savingWrite.variables?.id === profile.id;
  const savedAccess =
    saving.data?.id === profile.id ? saving.data.agentAccess : profile.agentAccess;
  const savedWrite =
    savingWrite.data?.id === profile.id
      ? savingWrite.data.agentWriteWorkouts
      : profile.agentWriteWorkouts;
  return {
    level: saving.isPending && sameAccessProfile ? saving.variables.level : savedAccess,
    choose: (value) => {
      if (isAgentAccess(value)) saving.mutate({ id: profile.id, level: value });
    },
    problem: sameAccessProfile ? (saving.error?.message ?? null) : null,
    canWriteWorkouts:
      savingWrite.isPending && sameWriteProfile ? savingWrite.variables.enabled : savedWrite,
    setWriteWorkouts: (enabled) => {
      savingWrite.mutate({ id: profile.id, enabled });
    },
    writeProblem: sameWriteProfile ? (savingWrite.error?.message ?? null) : null,
  };
}

// The agent access level of the open profile (task 10.4, spec agent-access "Access level
// per profile"). The MCP server reads the level on every tool call, so a saved change
// applies at once.
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { AgentAccess } from '../../../ipc/bindings/AgentAccess';
import type { Profile } from '../../../ipc/bindings/Profile';
import { setAgentAccess, setAgentWriteRoutes, setAgentWriteWorkouts } from '../../../ipc/profiles';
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
  /** Whether AI route planning, place search and route writes are enabled for this profile. */
  canWriteRoutes: boolean;
  /** Enables or disables AI route planning and route writes. */
  setWriteRoutes: (enabled: boolean) => void;
  /** Why the last route-write save failed, or `null`. */
  routeWriteProblem: string | null;
}

interface PermissionSwitch {
  enabled: boolean;
  set: (enabled: boolean) => void;
  problem: string | null;
}

/** One on/off permission of the profile, saved through `save` and read back with `read`. */
function usePermissionSwitch(
  profile: Profile,
  onChanged: (profile: Profile) => void,
  save: (id: string, enabled: boolean) => Promise<Profile>,
  read: (profile: Profile) => boolean,
): PermissionSwitch {
  const queryClient = useQueryClient();
  const saving = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => save(id, enabled),
    onSuccess: async (saved) => {
      onChanged(saved);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    },
  });
  const sameProfile = saving.variables?.id === profile.id;
  const stored = saving.data?.id === profile.id ? read(saving.data) : read(profile);
  return {
    enabled: saving.isPending && sameProfile ? saving.variables.enabled : stored,
    set: (enabled) => {
      saving.mutate({ id: profile.id, enabled });
    },
    problem: sameProfile ? (saving.error?.message ?? null) : null,
  };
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
  const workouts = usePermissionSwitch(
    profile,
    onChanged,
    setAgentWriteWorkouts,
    (p) => p.agentWriteWorkouts,
  );
  const routes = usePermissionSwitch(
    profile,
    onChanged,
    setAgentWriteRoutes,
    (p) => p.agentWriteRoutes,
  );
  const sameAccessProfile = saving.variables?.id === profile.id;
  const savedAccess =
    saving.data?.id === profile.id ? saving.data.agentAccess : profile.agentAccess;
  return {
    level: saving.isPending && sameAccessProfile ? saving.variables.level : savedAccess,
    choose: (value) => {
      if (isAgentAccess(value)) saving.mutate({ id: profile.id, level: value });
    },
    problem: sameAccessProfile ? (saving.error?.message ?? null) : null,
    canWriteWorkouts: workouts.enabled,
    setWriteWorkouts: workouts.set,
    writeProblem: workouts.problem,
    canWriteRoutes: routes.enabled,
    setWriteRoutes: routes.set,
    routeWriteProblem: routes.problem,
  };
}

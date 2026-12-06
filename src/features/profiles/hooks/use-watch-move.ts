// Links a watch to the open profile, and asks first when another profile owns it (spec
// profiles, "Watch already owned by another profile"). `link_watch` fails with kind
// `watch_owned`, which carries no name, so the owner's name comes from `owner_of` and
// `list_profiles` (docs/api/ipc.md, "Watch owner"). The watch import (next wave) calls
// `link` and starts importing from `onLinked`.
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import { IpcError } from '../../../ipc/invoke';
import { linkWatch, listProfiles, moveWatch, ownerOf } from '../../../ipc/profiles';
import { PROFILES_KEY } from './use-profiles';

/** A watch that another profile owns, waiting for the user to agree to move it. */
interface PendingMove {
  unitId: number;
  model: string;
  ownerName: string;
}

export interface WatchMove {
  /**
   * Links the watch. Calls `onLinked` at once when the watch is free; when another profile
   * owns it, sets `pending` instead. Rejects with the `IpcError` for any other failure.
   */
  link: (unitId: number, model: string) => Promise<void>;
  /** The watch the warning dialog asks about, or `null` when there is no warning. */
  pending: PendingMove | null;
  /** Why the last move failed, shown in the dialog. */
  problem: string | null;
  /** Moves the pending watch to this profile (`move_watch` with `confirm: true`). */
  confirm: () => Promise<void>;
  /** Closes the warning. Nothing moves. */
  cancel: () => void;
}

export function useWatchMove(profileId: string, onLinked: (profile: Profile) => void): WatchMove {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function ownerName(unitId: number): Promise<string> {
    const ownerId = await ownerOf(unitId);
    const profiles = await queryClient.query({
      queryKey: PROFILES_KEY,
      queryFn: listProfiles,
    });
    return profiles.find((p) => p.id === ownerId)?.name ?? 'another profile';
  }

  async function link(unitId: number, model: string) {
    let profile: Profile;
    try {
      profile = await linkWatch(profileId, unitId, model);
    } catch (error: unknown) {
      if (!(error instanceof IpcError) || error.kind !== 'watch_owned') throw error;
      setProblem(null);
      setPending({ unitId, model, ownerName: await ownerName(unitId) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    onLinked(profile);
  }

  async function confirm() {
    if (!pending) return;
    try {
      const profile = await moveWatch(pending.unitId, profileId, true);
      setPending(null);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
      onLinked(profile);
    } catch (error: unknown) {
      if (!(error instanceof IpcError)) throw error;
      setProblem(error.message);
    }
  }

  function cancel() {
    setPending(null);
    setProblem(null);
  }

  return { link, pending, problem, confirm, cancel };
}

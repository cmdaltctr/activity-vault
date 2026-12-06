// The app's one piece of view state (design D7: no router). The picker shows while no
// profile is open; every other view belongs to the open profile. Rust holds one open
// profile at a time (docs/api/ipc.md, "One open profile"), and this state follows it.
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import type { Profile } from '../ipc/bindings/Profile';
import { IpcError } from '../ipc/invoke';
import { closeProfile, openProfile } from '../ipc/profiles';
import type { View } from './views';

const PICKER: View = { name: 'picker' };
const OVERVIEW: View = { name: 'totals' };

interface Session {
  profile: Profile | null;
  view: View;
}

export interface AppState {
  /** The open profile, or `null` while the picker shows. */
  profile: Profile | null;
  view: View;
  /** A profile whose database is from another app version and needs a rebuild. */
  mismatch: Profile | null;
  /** A problem to show on the picker, for example why a profile did not open. */
  notice: string | null;
  /** True while `open_profile` runs. */
  isOpening: boolean;
  /** Opens a profile and shows its activity list. */
  open: (profile: Profile) => void;
  navigate: (view: View) => void;
  /** Closes the open profile and shows the picker (spec profiles, "Switch profile"). */
  switchProfile: () => Promise<void>;
  /** Keeps the open profile's details current after a rename or a watch link. */
  updateProfile: (profile: Profile) => void;
  /** Shows the picker after Rust closed the profile (delete), with an optional notice. */
  leave: (notice: string | null) => void;
  dismissMismatch: () => void;
  /**
   * Set while a rebuild runs. Rust has the profile closed until the rebuild ends, so
   * `navigate` and `switchProfile` do nothing then (a late abort or commit reopens it).
   */
  setRebuilding: (isRebuilding: boolean) => void;
}

export function useAppState(): AppState {
  const [session, setSession] = useState<Session>({ profile: null, view: PICKER });
  const [mismatch, setMismatch] = useState<Profile | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isRebuilding, setRebuilding] = useState(false);

  const opening = useMutation({
    mutationFn: (profile: Profile) => openProfile(profile.id),
    onMutate: () => {
      setNotice(null);
    },
    onSuccess: (profile) => {
      setSession({ profile, view: OVERVIEW });
      // A profile that opens has a current database, so no rebuild is waiting any more.
      setMismatch(null);
    },
    onError: (error, profile) => {
      if (error instanceof IpcError && error.kind === 'schema_mismatch') setMismatch(profile);
      else setNotice(error.message);
    },
  });

  function leave(problem: string | null) {
    setSession({ profile: null, view: PICKER });
    setNotice(problem);
  }

  async function switchProfile() {
    if (isRebuilding) return;
    try {
      await closeProfile();
      leave(null);
    } catch (error: unknown) {
      if (!(error instanceof IpcError)) throw error;
      leave(error.message);
    }
  }

  return {
    profile: session.profile,
    view: session.view,
    mismatch,
    notice,
    isOpening: opening.isPending,
    open: (profile) => {
      opening.mutate(profile);
    },
    navigate: (view) => {
      if (isRebuilding) return;
      setSession((current) => ({ ...current, view }));
    },
    switchProfile,
    updateProfile: (profile) => {
      setSession((current) => ({ ...current, profile }));
    },
    leave,
    dismissMismatch: () => {
      setMismatch(null);
    },
    setRebuilding,
  };
}

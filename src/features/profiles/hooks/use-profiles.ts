// The list of profiles for the picker. It belongs to no single profile, so its key is not
// under `['profile', id]`; create, rename and delete invalidate it.
import { useQuery } from '@tanstack/react-query';

import { listProfiles } from '../../../ipc/profiles';

export const PROFILES_KEY = ['profiles'] as const;

/** All profiles, in creation order. */
export function useProfiles() {
  return useQuery({ queryKey: PROFILES_KEY, queryFn: listProfiles });
}

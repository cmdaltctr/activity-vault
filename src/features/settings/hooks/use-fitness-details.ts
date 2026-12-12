// The open profile's sex and birth year (ADR-020), used only to rate VO2 Max.
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { Sex } from '../../../ipc/bindings/Sex';
import { setFitnessDetails } from '../../../ipc/profiles';
import { PROFILES_KEY } from '../../profiles/hooks/use-profiles';

interface FitnessDetailsControl {
  sex: Sex | null;
  birthYear: number | null;
  save: (sex: Sex | null, birthYear: number | null) => void;
  /** Why the last save failed, or `null`. */
  problem: string | null;
}

export function useFitnessDetails(
  profile: Profile,
  onChanged: (profile: Profile) => void,
): FitnessDetailsControl {
  const queryClient = useQueryClient();
  const saving = useMutation({
    mutationFn: (next: { sex: Sex | null; birthYear: number | null }) =>
      setFitnessDetails(profile.id, next.sex, next.birthYear),
    onSuccess: async (saved) => {
      onChanged(saved);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    },
  });
  const shown = saving.isPending ? saving.variables : (saving.data ?? profile);
  return {
    sex: shown.sex,
    birthYear: shown.birthYear,
    save: (sex, birthYear) => {
      saving.mutate({ sex, birthYear });
    },
    problem: saving.error?.message ?? null,
  };
}

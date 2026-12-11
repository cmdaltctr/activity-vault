// Query hook for the Overview hydration card. The key starts with ['profile', profileId],
// so imports and database rebuilds refresh it.
import { useQuery } from '@tanstack/react-query';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { getHydrationSummary } from '../../../ipc/hydration';

/** Hydration for `range` ending on `endDate` (`YYYY-MM-DD`). */
export function useHydration(profileId: string, range: HealthRange, endDate: string) {
  return useQuery({
    queryKey: ['profile', profileId, 'hydration', range, endDate],
    queryFn: () => getHydrationSummary(range, endDate),
    // Keep the card on screen while a new range loads, so it does not vanish and reappear.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === profileId ? previousData : undefined,
  });
}

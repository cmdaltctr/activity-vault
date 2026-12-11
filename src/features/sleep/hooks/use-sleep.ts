// Query hook for the Sleep page. Its key starts with ['profile', profileId], so imports and
// database rebuilds refresh it.
import { useQuery } from '@tanstack/react-query';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { getSleepSummary } from '../../../ipc/sleep';

/** Sleep for `range` ending on `endDate` (`YYYY-MM-DD`). */
export function useSleep(
  profileId: string,
  range: HealthRange,
  endDate: string,
  startDate: string | null,
) {
  return useQuery({
    queryKey: ['profile', profileId, 'sleep', range, startDate, endDate],
    queryFn: () => getSleepSummary(range, endDate, startDate),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === profileId ? previousData : undefined,
  });
}

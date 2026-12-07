// Query hook for the Heart Rate page. Key starts with ['profile', profileId], so
// imports and database rebuilds invalidate and refresh it automatically.
import { useQuery } from '@tanstack/react-query';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { getHeartRateSummary } from '../../../ipc/health';

/** Fetches the heart-rate summary for `range` ending on `endDate` (`YYYY-MM-DD`). */
export function useHeartRate(
  profileId: string,
  range: HealthRange,
  endDate: string,
  startDate: string | null = null,
) {
  return useQuery({
    queryKey: ['profile', profileId, 'heart-rate', range, startDate, endDate],
    queryFn: () => getHeartRateSummary(range, endDate, startDate),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === profileId ? previousData : undefined,
  });
}

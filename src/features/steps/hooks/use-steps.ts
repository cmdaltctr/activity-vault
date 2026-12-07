// Query hook for the Steps page. The key prefix `['profile', profileId]` matches the
// profile invalidation used after imports and database rebuilds.
import { useQuery } from '@tanstack/react-query';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { StepsGrouping } from '../../../ipc/bindings/StepsGrouping';
import { getStepsSummary } from '../../../ipc/health';

/** Steps summary for a profile, time range, end date (`YYYY-MM-DD`) and bucket grouping. */
export function useSteps(
  profileId: string,
  range: HealthRange,
  endDate: string,
  grouping: StepsGrouping,
  startDate: string | null = null,
) {
  return useQuery({
    queryKey: ['profile', profileId, 'steps', range, startDate, endDate, grouping],
    queryFn: () => getStepsSummary(range, endDate, grouping, startDate),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === profileId ? previousData : undefined,
  });
}

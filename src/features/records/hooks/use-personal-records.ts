// TanStack Query read hook for the Personal Records page (ADR-014).
// Query keys start with ['profile', profileId] so import/rebuild invalidation refreshes them.
import { useQuery } from '@tanstack/react-query';

import type { RecordPeriod } from '../../../ipc/bindings/RecordPeriod';
import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import { getPersonalRecords } from '../../../ipc/records';
import { todayLocalDate } from '../lib/format';

/** Fetches personal records and tab counts for `sportGroup` within `period`. */
export function usePersonalRecords(
  profileId: string,
  sportGroup: RecordSportGroup,
  period: RecordPeriod,
  referenceDate: string = todayLocalDate(),
) {
  return useQuery({
    queryKey: ['profile', profileId, 'personal-records', sportGroup, period, referenceDate],
    queryFn: () => getPersonalRecords(sportGroup, period, referenceDate),
    // Keep the previous sport/period response visible while fetching within the same profile
    // so tab count badges and the table never vanish and flicker between clicks.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === profileId ? previousData : undefined,
  });
}

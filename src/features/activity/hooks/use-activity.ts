// Loads one activity's summary and samples for the activity page (spec activity-detail).
// Keys start with ['profile', profileId], so an import or rebuild refreshes them.
import { useQuery } from '@tanstack/react-query';

import { getActivity, getActivitySeries } from '../../../ipc/queries';

/**
 * Samples sent to the page. The charts are about 1,000 CSS pixels wide, so more points
 * add no detail; the Rust thinning keeps heart-rate and altitude peaks (task 8.6).
 */
const SERIES_MAX_POINTS = 2000;

/** The summary and the samples, fetched at the same time. */
export function useActivity(profileId: string, activityId: number) {
  const detail = useQuery({
    queryKey: ['profile', profileId, 'activity', activityId],
    queryFn: () => getActivity(activityId),
  });
  const series = useQuery({
    queryKey: ['profile', profileId, 'activity', activityId, 'series'],
    queryFn: () =>
      getActivitySeries(activityId, { maxPoints: SERIES_MAX_POINTS, includePositions: true }),
  });
  return { detail, series };
}

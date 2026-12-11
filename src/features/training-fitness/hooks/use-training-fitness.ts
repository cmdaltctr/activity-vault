// Query hooks for the Training & Fitness page. Keys start with ['profile', profileId], so
// imports and database rebuilds refresh them.
import { useQuery } from '@tanstack/react-query';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { listGear, listWeeklyTrainingReports } from '../../../ipc/fitness-library';
import { getTrainingFitnessSummary } from '../../../ipc/training-fitness';

/** VO2 Max, fitness age, status and load for `sport` (null: all) and `range` (`startDate` is used by a custom range). */
export function useTrainingFitness(
  profileId: string,
  sport: string | null,
  range: HealthRange,
  endDate: string,
  startDate: string | null,
) {
  return useQuery({
    queryKey: ['profile', profileId, 'training-fitness', sport, range, startDate, endDate],
    queryFn: () => getTrainingFitnessSummary(sport, range, endDate, startDate),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === profileId ? previousData : undefined,
  });
}

/** All gear from Garmin Connect. */
export function useGear(profileId: string) {
  return useQuery({ queryKey: ['profile', profileId, 'gear'], queryFn: listGear });
}

/** Weekly training reports from Garmin Connect. */
export function useWeeklyReports(profileId: string) {
  return useQuery({
    queryKey: ['profile', profileId, 'weekly-training-reports'],
    queryFn: listWeeklyTrainingReports,
  });
}

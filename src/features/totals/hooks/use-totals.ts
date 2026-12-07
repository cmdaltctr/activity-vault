// Reads for the totals page. Keys start with ['profile', profileId], so an import or a
// rebuild, which invalidates that prefix, refreshes them.
import { useQuery } from '@tanstack/react-query';

import type { TotalsPeriod } from '../../../ipc/bindings/TotalsPeriod';
import { getMonthlyDistance, getTotals } from '../../../ipc/queries';

/** Totals per sport for a month or a year. */
export function useTotals(profileId: string, period: TotalsPeriod) {
  return useQuery({
    queryKey: ['profile', profileId, 'totals', period],
    queryFn: () => getTotals(period),
  });
}

/** Distance per sport for each month of `year`, for the chart. */
export function useMonthlyDistance(profileId: string, year: number) {
  return useQuery({
    queryKey: ['profile', profileId, 'monthly-distance', year],
    queryFn: () => getMonthlyDistance(year),
  });
}

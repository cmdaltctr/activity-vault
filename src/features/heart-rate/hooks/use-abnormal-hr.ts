// Query hook for abnormal heart-rate alerts in the Heart Rate page's shown window. The key
// starts with ['profile', profileId], so imports and rebuilds refresh it automatically.
import { useQuery } from '@tanstack/react-query';

import { listAbnormalHrEvents } from '../../../ipc/sleep';

/** Alerts from `startDate` to `endDate` (`YYYY-MM-DD`); idle until the window is known. */
export function useAbnormalHr(profileId: string, startDate: string | null, endDate: string | null) {
  return useQuery({
    queryKey: ['profile', profileId, 'abnormal-hr', startDate, endDate],
    queryFn: () => listAbnormalHrEvents(startDate ?? '', endDate ?? ''),
    enabled: startDate !== null && endDate !== null,
  });
}

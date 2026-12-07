// The installed version and the executable path (tasks 10.4 and 11.1). They do not change
// while the app runs, so one read is enough.
import { useQuery } from '@tanstack/react-query';

import { appInfo } from '../../../ipc/app';

export function useAppInfo() {
  return useQuery({ queryKey: ['app-info'], queryFn: appInfo, staleTime: Infinity });
}

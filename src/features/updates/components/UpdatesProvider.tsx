// Holds the one update state of the app (task 11.1). Mount it once, above both the picker
// and the open profile's shell, so the notice and Settings show the same update.
import type { ReactNode } from 'react';

import { UpdatesContext, useUpdateState } from '../hooks/use-updates';

export function UpdatesProvider({ children }: { children: ReactNode }) {
  const updates = useUpdateState();
  return <UpdatesContext value={updates}>{children}</UpdatesContext>;
}

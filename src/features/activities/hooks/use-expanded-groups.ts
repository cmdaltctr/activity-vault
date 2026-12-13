// Which multisport groups are open in the activity list, by table key (`g<first leg id>`).
// The profile frame holds it, so it outlives the list page: opening a leg and going back
// shows the group still open. It is not saved, so a restart shows every group closed.
import { useState } from 'react';

/** Every group starts closed. */
export function useExpandedGroups() {
  return useState<ReadonlySet<string>>(() => new Set());
}

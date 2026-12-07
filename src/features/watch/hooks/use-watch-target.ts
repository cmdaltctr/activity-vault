// Hook managing selected target watch and mount status for transfer and restore flows.
import { useState } from 'react';

import type { Watch } from '../../../ipc/bindings/Watch';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';

export interface WatchTargetState {
  watches: Watch[];
  unitId: number;
  hasWatch: boolean;
  isMounted: boolean;
  setChoice: (unitId: string) => void;
}

export function useWatchTarget(watches: Watch[], mountedWatches: WatchStatus[]): WatchTargetState {
  const [choice, setChoice] = useState(() => {
    const mountedOwned = watches.find((w) => mountedWatches.some((m) => m.unitId === w.unitId));
    return String((mountedOwned ?? watches[0])?.unitId ?? '');
  });

  const target = watches.find((w) => String(w.unitId) === choice) ?? watches[0];
  const unitId = target?.unitId ?? 0;
  const hasWatch = watches.length > 0;
  const isMounted = hasWatch && mountedWatches.some((m) => m.unitId === unitId);

  return { watches, unitId, hasWatch, isMounted, setChoice };
}

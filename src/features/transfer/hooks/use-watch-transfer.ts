// Shared transfer runner state for course and workout watch writes.
import { useState } from 'react';

import type { Watch } from '../../../ipc/bindings/Watch';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import { IpcError } from '../../../ipc/invoke';
import { useWatchTarget, type WatchTargetState } from '../../watch/hooks/use-watch-target';

interface WatchTransferState {
  target: WatchTargetState;
  sending: boolean;
  problem: string | null;
  outcome: WriteOutcome | null;
  runSend: (
    action: (unitId: number) => Promise<WriteOutcome>,
    fallbackError: string,
  ) => Promise<void>;
}

export function useWatchTransfer(
  watches: Watch[],
  mountedWatches: WatchStatus[],
): WatchTransferState {
  const target = useWatchTarget(watches, mountedWatches);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null);

  async function runSend(
    action: (unitId: number) => Promise<WriteOutcome>,
    fallbackError: string,
  ): Promise<void> {
    setProblem(null);
    setOutcome(null);
    setSending(true);
    try {
      setOutcome(await action(target.unitId));
    } catch (err: unknown) {
      setProblem(err instanceof IpcError ? err.message : fallbackError);
    } finally {
      setSending(false);
    }
  }

  return { target, sending, problem, outcome, runSend };
}

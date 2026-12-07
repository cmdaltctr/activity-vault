// Polls the mounted watches while a profile is open (task 5.6, spec activity-import "Detect a
// plugged-in watch": within 5 seconds of mounting). The next poll is scheduled only after
// the last one answered, so slow polls never overlap. The caller pauses the poll while an
// import runs: the counts change file by file then, and the poll resumes (and refreshes at
// once) when the run ends.
import { useEffect, useState } from 'react';

import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { IpcError } from '../../../ipc/invoke';
import { detectWatches } from '../../../ipc/watch';

export const POLL_MS = 3000;

export interface WatchPoll {
  watches: WatchStatus[];
  /** The "Removable Volumes" message when macOS denies access, else `null`. */
  problem: string | null;
  /** True while the first watch scan for the open profile is still in flight. */
  isChecking: boolean;
}

const NONE: WatchPoll = { watches: [], problem: null, isChecking: false };
const INITIAL: WatchPoll = { watches: [], problem: null, isChecking: true };

async function pollOnce(): Promise<WatchPoll> {
  try {
    return { watches: await detectWatches(), problem: null, isChecking: false };
  } catch (error: unknown) {
    if (error instanceof IpcError && error.kind === 'volume_access_denied') {
      return { watches: [], problem: error.message, isChecking: false };
    }
    // Any other failure hides the banner; a message every 3 seconds would only flicker.
    return NONE;
  }
}

export function useWatchPoll(isPaused: boolean): WatchPoll {
  const [poll, setPoll] = useState<WatchPoll>(() => (isPaused ? NONE : INITIAL));

  useEffect(() => {
    if (isPaused) return;
    let isActive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const next = await pollOnce();
      if (!isActive) return;
      setPoll(next);
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      isActive = false;
      clearTimeout(timer);
    };
  }, [isPaused]);

  return poll;
}

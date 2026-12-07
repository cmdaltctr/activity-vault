// Runs a database rebuild for the rebuild section in Settings and the schema-mismatch
// dialog (task 5.8, design D13). The run is cancelled when the user cancels or leaves (the
// component unmounts), and `runRebuild` then aborts it, so the old database stays.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { RebuildCounts } from '../../../ipc/bindings/RebuildCounts';
import { type RebuildOutcome, type RebuildProgress, runRebuild } from '../lib/run-rebuild';

export type RebuildState =
  | { name: 'idle' }
  /** The user chose "Rebuild database" and must confirm (spec "Rebuild"). */
  | { name: 'confirming' }
  /** `progress` is `null` until Rust has listed the archive. */
  | { name: 'running'; progress: RebuildProgress | null; isCancelling: boolean }
  | { name: 'done'; counts: RebuildCounts }
  | { name: 'cancelled' }
  | { name: 'failed'; message: string };

interface RebuildEvents {
  /** After a good rebuild. Rust has the rebuilt profile open (docs/api/ipc.md, "Rebuild"). */
  onRebuilt?: (counts: RebuildCounts) => void;
  /** After a failure that left the profile closed in Rust. The app shows the picker. */
  onProfileClosed?: (message: string) => void;
  /** `true` as a run starts, `false` once it has ended in Rust (aborted or committed). */
  onRunningChange?: (isRunning: boolean) => void;
}

export interface Rebuild {
  state: RebuildState;
  /** Asks the user to confirm. */
  ask: () => void;
  /** Closes the question, or clears a result. */
  dismiss: () => void;
  /** Starts the rebuild. Ignored while one runs. */
  start: () => void;
  /** Stops after the current file; the old database is kept. */
  cancel: () => void;
}

const IDLE: RebuildState = { name: 'idle' };

export function useRebuild(profile: Profile, events: RebuildEvents = {}): Rebuild {
  const queryClient = useQueryClient();
  const [state, setState] = useState<RebuildState>(IDLE);
  const running = useRef<AbortController | null>(null);

  // Leaving the page mid-run cancels the rebuild.
  useEffect(
    () => () => {
      running.current?.abort();
    },
    [],
  );

  async function finish(outcome: RebuildOutcome) {
    if (outcome.kind === 'done') {
      await queryClient.invalidateQueries({ queryKey: ['profile', profile.id] });
      setState({ name: 'done', counts: outcome.counts });
      events.onRebuilt?.(outcome.counts);
    } else if (outcome.kind === 'cancelled') {
      setState({ name: 'cancelled' });
    } else {
      setState({ name: 'failed', message: outcome.message });
      if (outcome.profileClosed) events.onProfileClosed?.(outcome.message);
    }
  }

  async function run() {
    const controller = new AbortController();
    running.current = controller;
    setState({ name: 'running', progress: null, isCancelling: false });
    events.onRunningChange?.(true);
    const outcome = await runRebuild(profile, controller.signal, (progress) => {
      setState((current) => (current.name === 'running' ? { ...current, progress } : current));
    });
    running.current = null;
    events.onRunningChange?.(false);
    await finish(outcome);
  }

  return {
    state,
    ask: () => {
      if (!running.current) setState({ name: 'confirming' });
    },
    dismiss: () => {
      if (!running.current) setState(IDLE);
    },
    start: () => {
      if (!running.current) void run();
    },
    cancel: () => {
      running.current?.abort();
      setState((current) =>
        current.name === 'running' ? { ...current, isCancelling: true } : current,
      );
    },
  };
}

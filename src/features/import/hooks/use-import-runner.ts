// Runs one import at a time for the open profile (task 5.5): folder, zip or watch. The loop
// is `runImport`; this hook binds it to IPC and React state. The session ends in the loop's
// `finally`, and at once when the profile closes or the shell unmounts mid-run, because an
// abandoned session blocks "Update and restart" (ADR-010).
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { ImportSource } from '../../../ipc/bindings/ImportSource';
import {
  endImport,
  importJsonFile,
  readImportFile,
  saveImportFile,
  saveImportMonitoring,
  skipImportFile,
  startImport,
} from '../../../ipc/import';
import { IpcError } from '../../../ipc/invoke';
import { processFile } from '../../../shared/lib/fit/process-file';
import type { ImportCounts } from '../lib/import-counts';
import { runImport, type RunSteps } from '../lib/run-import';

export type ImportPhase =
  | { name: 'idle' }
  | { name: 'scanning'; done: number; total: number }
  | { name: 'importing'; done: number; total: number }
  | { name: 'finished'; total: number; cancelled: boolean; counts: ImportCounts }
  | { name: 'failed'; message: string };

export interface ImportRunner {
  phase: ImportPhase;
  /** True while scanning or importing. A new start is ignored then. */
  isBusy: boolean;
  start: (source: ImportSource) => Promise<void>;
  /** Stops before the next file. Files already imported stay imported. */
  cancel: () => void;
  /** Hides the summary or the error. */
  dismiss: () => void;
  /** The dialog that asks for a folder or a zip. */
  isChooserOpen: boolean;
  openChooser: () => void;
  closeChooser: () => void;
}

/** Mutable state of the run in progress, shared with the unmount clean-up. */
interface RunState {
  isBusy: boolean;
  isCancelled: boolean;
  /** True from the start until the plan, a failure or the end: only then scan messages show. */
  isScanning: boolean;
  sessionId: string | null;
}

const IDLE: ImportPhase = { name: 'idle' };
const START_FAILED = 'The import could not start. Try again.';

function endQuietly(sessionId: string) {
  // `end_import` is safe twice; closing the profile ends the session anyway.
  endImport(sessionId).catch(() => undefined);
}

/** Binds the loop to the IPC commands for one source. */
function ipcSteps(
  source: ImportSource,
  timeZone: string,
  run: RunState,
  show: (phase: ImportPhase) => void,
): RunSteps {
  return {
    start: () =>
      startImport(source, ({ done, total }) => {
        // Channel messages can arrive after the plan or the end; they must not undo either.
        if (run.isScanning) show({ name: 'scanning', done, total });
      }),
    process: (sessionId, file) =>
      processFile(
        {
          read: () => readImportFile(sessionId, file.index),
          save: (activities) => saveImportFile(sessionId, file.index, activities),
          saveMonitoring: (monitoring) => saveImportMonitoring(sessionId, file.index, monitoring),
          skip: (status) => skipImportFile(sessionId, file.index, status),
        },
        timeZone,
      ),
    processJson: (sessionId, file) => importJsonFile(sessionId, file.index),
    end: endImport,
    isCancelled: () => run.isCancelled,
    onPlan: (plan) => {
      run.sessionId = plan.sessionId;
      run.isScanning = false;
      show({ name: 'importing', done: 0, total: plan.newFiles.length });
    },
    onFile: (done, total) => {
      show({ name: 'importing', done, total });
    },
  };
}

export function useImportRunner(profileId: string, timeZone: string): ImportRunner {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<ImportPhase>(IDLE);
  const [isChooserOpen, setChooserOpen] = useState(false);
  const runRef = useRef<RunState>({
    isBusy: false,
    isCancelled: false,
    isScanning: false,
    sessionId: null,
  });

  useEffect(() => {
    const run = runRef.current;
    return () => {
      run.isCancelled = true;
      if (run.sessionId !== null) endQuietly(run.sessionId);
    };
  }, [profileId]);

  async function start(source: ImportSource) {
    const run = runRef.current;
    if (run.isBusy) return;
    Object.assign(run, { isBusy: true, isCancelled: false, isScanning: true, sessionId: null });
    setPhase({ name: 'scanning', done: 0, total: 0 });
    try {
      const outcome = await runImport(ipcSteps(source, timeZone, run, setPhase));
      if (outcome.kind === 'dialog_cancelled') {
        setPhase(IDLE);
        return;
      }
      setPhase({ name: 'finished', ...outcome });
      await queryClient.invalidateQueries({ queryKey: ['profile', profileId] });
    } catch (error: unknown) {
      setPhase({
        name: 'failed',
        message: error instanceof IpcError ? error.message : START_FAILED,
      });
    } finally {
      Object.assign(run, { isBusy: false, isScanning: false, sessionId: null });
    }
  }

  return {
    phase,
    isBusy: phase.name === 'scanning' || phase.name === 'importing',
    start,
    cancel: () => {
      runRef.current.isCancelled = true;
    },
    dismiss: () => {
      if (!runRef.current.isBusy) setPhase(IDLE);
    },
    isChooserOpen,
    openChooser: () => {
      setChooserOpen(true);
    },
    closeChooser: () => {
      setChooserOpen(false);
    },
  };
}

// The app's update state and its actions (task 11.1, spec app-updates, design D12). The
// launch check runs once after the first render, so it never blocks the profile picker.
// `UpdatesProvider` holds the state; the notice and Settings read it with `useUpdates`.
import { createContext, useContext, useEffect, useReducer, useRef } from 'react';

import { IpcError } from '../../../ipc/invoke';
import { checkForUpdate, installUpdate } from '../../../ipc/updates';
import { failureOf, INITIAL_STATE, updateReducer, type UpdateState } from '../lib/update-state';

export interface Updates {
  state: UpdateState;
  /** "Check for updates" in Settings. */
  check: () => Promise<void>;
  /** "Update and restart", and "Try again" after a failed download. */
  install: () => void;
  /** "Later": hides the notice until the next launch. */
  later: () => void;
}

export const UpdatesContext = createContext<Updates | null>(null);

const CHECK_FAILED = 'The update check failed. Try again later.';

/** The state behind `UpdatesProvider`. Use `useUpdates` everywhere else. */
export function useUpdateState(): Updates {
  const [state, dispatch] = useReducer(updateReducer, INITIAL_STATE);
  // A second click before React draws the progress must not send a second install.
  const isInstalling = useRef(false);

  async function check(isLaunch: boolean) {
    dispatch({ type: 'check_started' });
    try {
      dispatch({ type: 'check_done', info: await checkForUpdate() });
    } catch (error: unknown) {
      const message = error instanceof IpcError ? error.message : CHECK_FAILED;
      dispatch({ type: 'check_failed', message, isLaunch });
    }
  }

  async function install() {
    if (isInstalling.current) return;
    isInstalling.current = true;
    dispatch({ type: 'install_started' });
    try {
      // On success the app restarts, so nothing comes after this call.
      await installUpdate((progress) => {
        dispatch({ type: 'progress', progress });
      });
    } catch (error: unknown) {
      isInstalling.current = false;
      dispatch({ type: 'install_failed', failure: failureOf(error) });
    }
  }

  // In development StrictMode runs this twice; a second check is harmless.
  useEffect(() => {
    void check(true);
  }, []);

  return {
    state,
    check: () => check(false),
    install: () => {
      void install();
    },
    later: () => {
      dispatch({ type: 'later' });
    },
  };
}

export function useUpdates(): Updates {
  const updates = useContext(UpdatesContext);
  if (!updates) throw new Error('useUpdates needs an UpdatesProvider above it.');
  return updates;
}

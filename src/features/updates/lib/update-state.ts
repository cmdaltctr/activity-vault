// What the app knows about an update, and how each step changes it (task 11.1, spec
// app-updates, design D12). The launch check, "Check for updates" in Settings, the notice
// and "Update and restart" all share this one state.
import type { UpdateInfo } from '../../../ipc/bindings/UpdateInfo';
import type { UpdateProgress } from '../../../ipc/bindings/UpdateProgress';
import { IpcError } from '../../../ipc/invoke';

/** Why "Update and restart" stopped. The installed version keeps working in every case. */
interface UpdateFailure {
  title: string;
  message: string;
  /** True when trying the same update again can work. */
  canRetry: boolean;
}

/** A phase that holds an update already found and not installed. */
type KnownUpdate =
  | { name: 'available'; info: UpdateInfo }
  | { name: 'install_failed'; info: UpdateInfo; failure: UpdateFailure };

export type UpdatePhase =
  | { name: 'idle' }
  /** `known` is the phase before the check, so a failed check can go back to it. */
  | { name: 'checking'; known: KnownUpdate | null }
  | { name: 'latest' }
  | { name: 'check_failed'; message: string }
  | KnownUpdate
  /** `progress` is `null` until the first chunk arrives. */
  | { name: 'installing'; info: UpdateInfo; progress: UpdateProgress | null };

export interface UpdateState {
  phase: UpdatePhase;
  /** True after "Later". The state lives in memory, so the notice shows again next launch. */
  isNoticeHidden: boolean;
}

export type UpdateEvent =
  | { type: 'check_started' }
  | { type: 'check_done'; info: UpdateInfo | null }
  | { type: 'check_failed'; message: string; isLaunch: boolean }
  | { type: 'later' }
  | { type: 'install_started' }
  | { type: 'progress'; progress: UpdateProgress }
  | { type: 'install_failed'; failure: UpdateFailure };

export const INITIAL_STATE: UpdateState = { phase: { name: 'idle' }, isNoticeHidden: false };

function withPhase(state: UpdateState, phase: UpdatePhase): UpdateState {
  return { ...state, phase };
}

type InstallEvent = Extract<
  UpdateEvent,
  { type: 'install_started' | 'progress' | 'install_failed' }
>;

/** The install events. They only apply in the phase they belong to. */
function installReducer(state: UpdateState, event: InstallEvent): UpdateState {
  const { phase } = state;
  if (event.type === 'install_started') {
    if (phase.name !== 'available' && phase.name !== 'install_failed') return state;
    return {
      phase: { name: 'installing', info: phase.info, progress: null },
      isNoticeHidden: false,
    };
  }
  if (phase.name !== 'installing') return state;
  if (event.type === 'progress') return withPhase(state, { ...phase, progress: event.progress });
  return withPhase(state, { name: 'install_failed', info: phase.info, failure: event.failure });
}

function knownUpdate(phase: UpdatePhase): KnownUpdate | null {
  return phase.name === 'available' || phase.name === 'install_failed' ? phase : null;
}

/** A failed check keeps an update already found, so "Try again" or the notice stays. */
function checkFailed(state: UpdateState, message: string, isLaunch: boolean): UpdateState {
  const { phase } = state;
  if (phase.name === 'checking' && phase.known) return withPhase(state, phase.known);
  // The launch check is silent when offline (spec "Offline"); Rust logs one line.
  return withPhase(state, isLaunch ? { name: 'idle' } : { name: 'check_failed', message });
}

export function updateReducer(state: UpdateState, event: UpdateEvent): UpdateState {
  switch (event.type) {
    case 'check_started':
      return withPhase(state, { name: 'checking', known: knownUpdate(state.phase) });
    case 'check_done':
      // A found update shows the notice again, so "Check for updates" after "Later" can
      // still install it.
      return event.info
        ? { phase: { name: 'available', info: event.info }, isNoticeHidden: false }
        : withPhase(state, { name: 'latest' });
    case 'check_failed':
      return checkFailed(state, event.message, event.isLaunch);
    case 'later':
      // The update is queued in Rust while it installs; hiding the notice would hide progress.
      return state.phase.name === 'installing' ? state : { ...state, isNoticeHidden: true };
    default:
      return installReducer(state, event);
  }
}

/** True when the "Update available" notice shows. */
export function isNoticeShown(state: UpdateState): boolean {
  const { name } = state.phase;
  const hasUpdate = name === 'available' || name === 'installing' || name === 'install_failed';
  return hasUpdate && !state.isNoticeHidden;
}

/** True when "Check for updates" can run. */
export function canCheck(state: UpdateState): boolean {
  const { name } = state.phase;
  return name !== 'checking' && name !== 'installing';
}

const FALLBACK_MESSAGE = 'The installed version keeps working. Try again later.';

/** Turns an `installUpdate` rejection into what the notice shows (docs/api/ipc.md). */
export function failureOf(error: unknown): UpdateFailure {
  if (!(error instanceof IpcError)) {
    return { title: 'Update failed', message: FALLBACK_MESSAGE, canRetry: true };
  }
  const { kind, message } = error;
  switch (kind) {
    case 'update_not_verified':
      return { title: 'Update could not be verified', message, canRetry: false };
    case 'app_not_in_applications':
      return { title: 'Move Activity Vault to Applications', message, canRetry: false };
    case 'invalid_input':
      // No checked update ("Check for updates first."): the same call fails again.
      return { title: 'Update failed', message, canRetry: false };
    default:
      return { title: 'Update failed', message, canRetry: true };
  }
}

/** The share downloaded, 0 to 100, or `null` when the size is not known yet. */
export function downloadPercent(progress: UpdateProgress | null): number | null {
  if (!progress?.total) return null;
  return Math.min(100, (progress.downloaded / progress.total) * 100);
}

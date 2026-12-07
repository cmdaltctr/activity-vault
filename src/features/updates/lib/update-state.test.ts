import { describe, expect, test } from 'vitest';

import type { UpdateInfo } from '../../../ipc/bindings/UpdateInfo';
import { IpcError } from '../../../ipc/invoke';
import {
  canCheck,
  downloadPercent,
  failureOf,
  INITIAL_STATE,
  isNoticeShown,
  updateReducer,
  type UpdateEvent,
  type UpdateState,
} from './update-state';

const INFO: UpdateInfo = { version: '1.3.0', currentVersion: '1.2.0', notes: 'Faster import.' };
const FAILURE = { title: 'Update failed', message: 'Try again.', canRetry: true };

function after(...events: UpdateEvent[]): UpdateState {
  return events.reduce(updateReducer, INITIAL_STATE);
}

const AVAILABLE = after({ type: 'check_started' }, { type: 'check_done', info: INFO });
const INSTALLING = updateReducer(AVAILABLE, { type: 'install_started' });

describe('updateReducer (spec app-updates, design D12)', () => {
  test('starts idle with the notice not hidden', () => {
    expect(INITIAL_STATE).toEqual({ phase: { name: 'idle' }, isNoticeHidden: false });
  });

  test('a check that finds a newer version makes it available', () => {
    expect(after({ type: 'check_started' }).phase).toEqual({ name: 'checking', known: null });
    expect(AVAILABLE.phase).toEqual({ name: 'available', info: INFO });
  });

  test('a check that finds nothing says this is the latest version', () => {
    expect(after({ type: 'check_started' }, { type: 'check_done', info: null }).phase).toEqual({
      name: 'latest',
    });
  });

  test('a failed launch check is silent (spec "Offline")', () => {
    const state = after(
      { type: 'check_started' },
      { type: 'check_failed', message: 'Offline.', isLaunch: true },
    );
    expect(state.phase).toEqual({ name: 'idle' });
  });

  test('a failed manual check says why', () => {
    const state = after(
      { type: 'check_started' },
      { type: 'check_failed', message: 'Offline.', isLaunch: false },
    );
    expect(state.phase).toEqual({ name: 'check_failed', message: 'Offline.' });
  });

  test('a failed manual check keeps an update already found', () => {
    const checking = updateReducer(AVAILABLE, { type: 'check_started' });
    const failed = updateReducer(checking, {
      type: 'check_failed',
      message: 'Offline.',
      isLaunch: false,
    });
    expect(failed.phase).toEqual(AVAILABLE.phase);
  });

  test('a failed manual check after a failed install keeps "Try again" (spec "Download fails")', () => {
    const installFailed = updateReducer(INSTALLING, { type: 'install_failed', failure: FAILURE });
    const checking = updateReducer(installFailed, { type: 'check_started' });
    const failed = updateReducer(checking, {
      type: 'check_failed',
      message: 'Offline.',
      isLaunch: false,
    });
    expect(failed.phase).toEqual(installFailed.phase);
    expect(updateReducer(failed, { type: 'install_started' }).phase).toEqual(INSTALLING.phase);
  });

  test('"Later" hides the notice and keeps the update (spec "Later")', () => {
    const state = updateReducer(AVAILABLE, { type: 'later' });
    expect(state).toEqual({ phase: AVAILABLE.phase, isNoticeHidden: true });
  });

  test('"Later" is ignored while the update installs', () => {
    expect(updateReducer(INSTALLING, { type: 'later' })).toBe(INSTALLING);
  });

  test('install starts with no progress and shows the notice again', () => {
    const hidden = updateReducer(AVAILABLE, { type: 'later' });
    expect(updateReducer(hidden, { type: 'install_started' })).toEqual({
      phase: { name: 'installing', info: INFO, progress: null },
      isNoticeHidden: false,
    });
  });

  test('progress updates the installing phase', () => {
    const progress = { downloaded: 5, total: 10 };
    expect(updateReducer(INSTALLING, { type: 'progress', progress }).phase).toEqual({
      name: 'installing',
      info: INFO,
      progress,
    });
  });

  test('a failed install keeps the update, so "Try again" can install it', () => {
    const failed = updateReducer(INSTALLING, { type: 'install_failed', failure: FAILURE });
    expect(failed.phase).toEqual({ name: 'install_failed', info: INFO, failure: FAILURE });
    expect(updateReducer(failed, { type: 'install_started' }).phase).toEqual({
      name: 'installing',
      info: INFO,
      progress: null,
    });
  });

  test.each<[string, UpdateState]>([
    ['idle', INITIAL_STATE],
    ['checking', after({ type: 'check_started' })],
    ['latest', after({ type: 'check_done', info: null })],
    ['installing', INSTALLING],
  ])('install_started is ignored when %s', (_name, state) => {
    expect(updateReducer(state, { type: 'install_started' })).toBe(state);
  });

  test.each<[string, UpdateState]>([
    ['idle', INITIAL_STATE],
    ['available', AVAILABLE],
  ])('progress and install_failed are ignored when %s', (_name, state) => {
    expect(updateReducer(state, { type: 'progress', progress: { downloaded: 1, total: 2 } })).toBe(
      state,
    );
    expect(updateReducer(state, { type: 'install_failed', failure: FAILURE })).toBe(state);
  });

  test('a check keeps the hidden flag until it finds nothing', () => {
    const hidden = updateReducer(AVAILABLE, { type: 'later' });
    const checking = updateReducer(hidden, { type: 'check_started' });
    expect(checking.isNoticeHidden).toBe(true);
    expect(updateReducer(checking, { type: 'check_done', info: null }).isNoticeHidden).toBe(true);
  });

  test('a manual check that finds the update shows the notice again', () => {
    const hidden = updateReducer(AVAILABLE, { type: 'later' });
    const checking = updateReducer(hidden, { type: 'check_started' });
    expect(updateReducer(checking, { type: 'check_done', info: INFO })).toEqual(AVAILABLE);
  });
});

describe('isNoticeShown', () => {
  test.each<[string, UpdateState, boolean]>([
    ['idle', INITIAL_STATE, false],
    ['checking', after({ type: 'check_started' }), false],
    ['latest', after({ type: 'check_done', info: null }), false],
    ['check failed', after({ type: 'check_failed', message: 'x', isLaunch: false }), false],
    ['available', AVAILABLE, true],
    ['installing', INSTALLING, true],
    [
      'install failed',
      updateReducer(INSTALLING, { type: 'install_failed', failure: FAILURE }),
      true,
    ],
    ['available after "Later"', updateReducer(AVAILABLE, { type: 'later' }), false],
  ])('%s', (_name, state, shown) => {
    expect(isNoticeShown(state)).toBe(shown);
  });
});

describe('canCheck ("Check for updates" in Settings)', () => {
  test.each<[string, UpdateState, boolean]>([
    ['idle', INITIAL_STATE, true],
    ['checking', after({ type: 'check_started' }), false],
    ['latest', after({ type: 'check_done', info: null }), true],
    ['available', AVAILABLE, true],
    ['installing', INSTALLING, false],
  ])('%s', (_name, state, allowed) => {
    expect(canCheck(state)).toBe(allowed);
  });
});

describe('failureOf (spec "Tampered download", "Download fails", "App not in Applications")', () => {
  const ipc = (kind: string) => new IpcError({ kind, message: `Rust says ${kind}.` });

  test('a failed download offers "Try again"', () => {
    expect(failureOf(ipc('update_failed'))).toEqual({
      title: 'Update failed',
      message: 'Rust says update_failed.',
      canRetry: true,
    });
  });

  test('a bad signature installs nothing and offers no retry', () => {
    expect(failureOf(ipc('update_not_verified'))).toEqual({
      title: 'Update could not be verified',
      message: 'Rust says update_not_verified.',
      canRetry: false,
    });
  });

  test('an app outside Applications is asked to move first', () => {
    expect(failureOf(ipc('app_not_in_applications'))).toEqual({
      title: 'Move Activity Vault to Applications',
      message: 'Rust says app_not_in_applications.',
      canRetry: false,
    });
  });

  test('no checked update asks for a new check, with no retry', () => {
    expect(failureOf(ipc('invalid_input'))).toEqual({
      title: 'Update failed',
      message: 'Rust says invalid_input.',
      canRetry: false,
    });
  });

  test('an internal failure offers "Try again"', () => {
    expect(failureOf(ipc('internal'))).toEqual({
      title: 'Update failed',
      message: 'Rust says internal.',
      canRetry: true,
    });
  });

  test('an error that is not an IpcError gets a plain message', () => {
    expect(failureOf(new TypeError('bug'))).toEqual({
      title: 'Update failed',
      message: 'The installed version keeps working. Try again later.',
      canRetry: true,
    });
  });
});

describe('downloadPercent', () => {
  test('is unknown before the first chunk and when the size is unknown', () => {
    expect(downloadPercent(null)).toBeNull();
    expect(downloadPercent({ downloaded: 100, total: null })).toBeNull();
    expect(downloadPercent({ downloaded: 0, total: 0 })).toBeNull();
  });

  test('is the share downloaded, from 0 to 100', () => {
    expect(downloadPercent({ downloaded: 0, total: 200 })).toBe(0);
    expect(downloadPercent({ downloaded: 50, total: 200 })).toBe(25);
    expect(downloadPercent({ downloaded: 200, total: 200 })).toBe(100);
  });

  test('never goes over 100', () => {
    expect(downloadPercent({ downloaded: 300, total: 200 })).toBe(100);
  });
});

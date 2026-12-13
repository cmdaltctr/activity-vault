import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { IpcError } from '../../../ipc/invoke';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { PROFILES_KEY } from './use-profiles';
import { useWatchMove, type WatchMove } from './use-watch-move';

const ME = '11111111-1111-4111-8111-111111111111';
const ALEX = '22222222-2222-4222-8222-222222222222';
const UNIT = 3_900_000_001;

function profile(id: string, name: string): Profile {
  return {
    id,
    name,
    colour: 'blue',
    timeZone: 'Europe/London',
    agentAccess: 'off',
    agentWriteWorkouts: false,
    agentWriteRoutes: false,
    sex: null,
    birthYear: null,
    watches: [],
  };
}

const LINKED = {
  ...profile(ME, 'Me'),
  watches: [{ unitId: UNIT, model: 'fenix 3 HR', autoBackup: false }],
};

type Failure = { kind: string; message: string } | undefined;

/** Mocks the profile commands; `link_watch` and `move_watch` fail when given a failure. */
function mockCommands(linkError?: Failure, moveError?: Failure) {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    switch (cmd) {
      case 'link_watch':
        return linkError ? throwValue(linkError) : LINKED;
      case 'owner_of':
        return ALEX;
      case 'list_profiles':
        return [profile(ME, 'Me'), profile(ALEX, 'Alex')];
      case 'move_watch':
        return moveError ? throwValue(moveError) : LINKED;
      default:
        return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    }
  });
  return sent;
}

const OWNED = { kind: 'watch_owned', message: 'This watch belongs to another profile.' };

async function renderHook() {
  const onLinked = vi.fn();
  const latest: { move?: WatchMove } = {};
  function Probe() {
    latest.move = useWatchMove(ME, onLinked);
    return null;
  }
  const { client } = await render(<Probe />);
  const move = () => {
    if (!latest.move) throw new Error('hook did not render');
    return latest.move;
  };
  return { move, onLinked, client };
}

test('a free watch links at once, with no warning', async () => {
  const sent = mockCommands();
  const { move, onLinked } = await renderHook();
  await act(() => move().link(UNIT, 'fenix 3 HR'));
  expect(onLinked).toHaveBeenCalledWith(LINKED);
  expect(move().pending).toBeNull();
  expect(sent.map(([cmd]) => cmd)).toEqual(['link_watch']);
});

test('a watch owned by Alex asks first, then moves with confirm: true (spec profiles)', async () => {
  const sent = mockCommands(OWNED);
  const { move, onLinked } = await renderHook();
  await act(() => move().link(UNIT, 'fenix 3 HR'));
  await settle();
  expect(move().pending).toEqual({ unitId: UNIT, model: 'fenix 3 HR', ownerName: 'Alex' });
  expect(onLinked).not.toHaveBeenCalled();
  expect(sent.map(([cmd]) => cmd)).not.toContain('move_watch');

  await act(() => move().confirm());
  expect(sent.at(-1)).toEqual(['move_watch', { unitId: UNIT, to: ME, confirm: true }]);
  expect(onLinked).toHaveBeenCalledWith(LINKED);
  expect(move().pending).toBeNull();
});

test('cancel closes the warning and moves nothing', async () => {
  const sent = mockCommands(OWNED);
  const { move, onLinked } = await renderHook();
  await act(() => move().link(UNIT, 'fenix 3 HR'));
  act(() => {
    move().cancel();
  });
  expect(move().pending).toBeNull();
  expect(onLinked).not.toHaveBeenCalled();
  expect(sent.map(([cmd]) => cmd)).not.toContain('move_watch');
});

test('any other failure reaches the caller and shows no warning', async () => {
  mockCommands({ kind: 'io', message: 'The disk is full.' });
  const { move } = await renderHook();
  let error: unknown;
  await act(async () => {
    error = await move()
      .link(UNIT, 'fenix 3 HR')
      .catch((e: unknown) => e);
  });
  expect(error).toBeInstanceOf(IpcError);
  expect(error).toMatchObject({ kind: 'io' });
  expect(move().pending).toBeNull();
});

test('a failed move keeps the warning open and says why', async () => {
  mockCommands(OWNED, { kind: 'not_found', message: 'This profile no longer exists.' });
  const { move, onLinked } = await renderHook();
  await act(() => move().link(UNIT, 'fenix 3 HR'));
  await act(() => move().confirm());
  expect(move().problem).toBe('This profile no longer exists.');
  expect(move().pending).not.toBeNull();
  expect(onLinked).not.toHaveBeenCalled();
});

test('a free watch link refreshes the profile list, so the picker shows the watch', async () => {
  mockCommands();
  const { move, client } = await renderHook();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(() => move().link(UNIT, 'fenix 3 HR'));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: PROFILES_KEY });
});

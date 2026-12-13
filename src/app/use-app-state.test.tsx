import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test } from 'vitest';

import type { Profile } from '../ipc/bindings/Profile';
import { throwValue } from '../ipc/test-helpers';
import { render, settle } from '../test/render';
import { useAppState, type AppState } from './use-app-state';

const ALEX: Profile = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  name: 'Alex',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [],
};

/** Mocks IPC; `open_profile` fails with `openError` when it is given. */
function mockCommands(openError?: { kind: string; message: string }) {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'open_profile') return openError ? throwValue(openError) : ALEX;
    return null;
  });
  return sent;
}

async function renderState() {
  const latest: { state?: AppState } = {};
  function Probe() {
    latest.state = useAppState();
    return null;
  }
  await render(<Probe />);
  return () => {
    if (!latest.state) throw new Error('hook did not render');
    return latest.state;
  };
}

async function openAlex(state: () => AppState) {
  act(() => {
    state().open(ALEX);
  });
  await settle();
}

test('starts on the picker with no profile open', async () => {
  mockCommands();
  const state = await renderState();
  expect(state().profile).toBeNull();
  expect(state().view).toEqual({ name: 'picker' });
});

test('a tile opens its profile on Overview', async () => {
  const sent = mockCommands();
  const state = await renderState();
  await openAlex(state);
  expect(sent).toEqual([['open_profile', { id: ALEX.id }]]);
  expect(state().profile).toEqual(ALEX);
  expect(state().view).toEqual({ name: 'totals' });
});

test('schema_mismatch stays on the picker and asks for a rebuild', async () => {
  mockCommands({ kind: 'schema_mismatch', message: 'Rebuild the database.' });
  const state = await renderState();
  await openAlex(state);
  expect(state().profile).toBeNull();
  expect(state().view).toEqual({ name: 'picker' });
  expect(state().mismatch).toEqual(ALEX);
  expect(state().notice).toBeNull();

  act(() => {
    state().dismissMismatch();
  });
  expect(state().mismatch).toBeNull();
});

test('any other open failure stays on the picker and says why', async () => {
  mockCommands({ kind: 'sqlite', message: 'The database could not be read.' });
  const state = await renderState();
  await openAlex(state);
  expect(state().profile).toBeNull();
  expect(state().mismatch).toBeNull();
  expect(state().notice).toBe('The database could not be read.');
});

test('"Switch profile" closes the profile and shows the picker (spec "Switch")', async () => {
  const sent = mockCommands();
  const state = await renderState();
  await openAlex(state);
  act(() => {
    state().navigate({ name: 'totals' });
  });
  expect(state().view).toEqual({ name: 'totals' });

  await act(() => state().switchProfile());
  expect(sent.at(-1)).toEqual(['close_profile', {}]);
  expect(state().profile).toBeNull();
  expect(state().view).toEqual({ name: 'picker' });
});

test('deleting the open profile returns to the picker (spec "Delete the open profile")', async () => {
  mockCommands();
  const state = await renderState();
  await openAlex(state);
  act(() => {
    state().leave('The folder could not be moved to the Bin.');
  });
  expect(state().profile).toBeNull();
  expect(state().view).toEqual({ name: 'picker' });
  expect(state().notice).toBe('The folder could not be moved to the Bin.');
});

test('a new open attempt clears the last notice', async () => {
  mockCommands({ kind: 'sqlite', message: 'The database could not be read.' });
  const state = await renderState();
  await openAlex(state);
  expect(state().notice).not.toBeNull();

  mockCommands();
  await openAlex(state);
  expect(state().notice).toBeNull();
});

test('opening the profile after a rebuild closes the mismatch dialog', async () => {
  mockCommands({ kind: 'schema_mismatch', message: 'Rebuild the database.' });
  const state = await renderState();
  await openAlex(state);
  expect(state().mismatch).toEqual(ALEX);

  // The dialog's "Open profile" after a rebuild goes through the normal open path.
  mockCommands();
  await openAlex(state);
  expect(state().profile).toEqual(ALEX);
  expect(state().mismatch).toBeNull();
});

// A rebuild closes the profile in Rust until it ends. Leaving mid-run would show pages with
// no open profile, and a late abort or commit would reopen this profile over another one.
test('while a rebuild runs, navigation and "Switch profile" are ignored', async () => {
  const sent = mockCommands();
  const state = await renderState();
  await openAlex(state);
  act(() => {
    state().navigate({ name: 'settings' });
    state().setRebuilding(true);
  });
  act(() => {
    state().navigate({ name: 'list' });
  });
  await act(() => state().switchProfile());
  expect(state().view).toEqual({ name: 'settings' });
  expect(state().profile).toEqual(ALEX);
  expect(sent.map(([cmd]) => cmd)).not.toContain('close_profile');

  act(() => {
    state().setRebuilding(false);
  });
  act(() => {
    state().navigate({ name: 'list' });
  });
  expect(state().view).toEqual({ name: 'list' });
});

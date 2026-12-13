import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useState } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { PROFILES_KEY } from '../../profiles/hooks/use-profiles';
import { type AgentAccessControl, useAgentAccess } from './use-agent-access';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Me',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [],
};

async function renderHook() {
  const onChanged = vi.fn();
  const latest: { access?: AgentAccessControl } = {};
  function Probe() {
    latest.access = useAgentAccess(PROFILE, onChanged);
    return null;
  }
  const { client } = await render(<Probe />);
  const access = () => {
    if (!latest.access) throw new Error('hook did not render');
    return latest.access;
  };
  return { access, onChanged, client };
}

test('choosing a level saves it for this profile and passes the saved profile on', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    return { ...PROFILE, agentAccess: 'stats' };
  });
  const { access, onChanged, client } = await renderHook();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  expect(access().level).toBe('off');
  act(() => {
    access().choose('stats');
  });
  await settle();
  expect(access().level).toBe('stats');
  expect(sent).toEqual([['set_agent_access', { id: PROFILE.id, level: 'stats' }]]);
  expect(onChanged).toHaveBeenCalledWith({ ...PROFILE, agentAccess: 'stats' });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: PROFILES_KEY });
  expect(access().problem).toBeNull();
});

test('a value that is not a level is ignored', async () => {
  const sent: string[] = [];
  mockIPC((cmd) => {
    sent.push(cmd);
    return PROFILE;
  });
  const { access } = await renderHook();
  act(() => {
    access().choose('everything');
  });
  await settle();
  expect(sent).toEqual([]);
});

test('a failed save says why and shows the stored level again', async () => {
  mockIPC(() => throwValue({ kind: 'io', message: 'The settings could not be saved.' }));
  const { access, onChanged } = await renderHook();
  act(() => {
    access().choose('stats_routes');
  });
  await settle();
  expect(access().problem).toBe('The settings could not be saved.');
  expect(access().level).toBe('off');
  expect(onChanged).not.toHaveBeenCalled();
});

test('toggling workout writes saves it for this profile and invalidates profiles', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    const { enabled } = args as { enabled: boolean };
    return { ...PROFILE, agentWriteWorkouts: enabled };
  });
  const { access, onChanged, client } = await renderHook();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  expect(access().canWriteWorkouts).toBe(false);

  act(() => {
    access().setWriteWorkouts(true);
  });
  await settle();
  expect(access().canWriteWorkouts).toBe(true);
  expect(sent).toEqual([['set_agent_write_workouts', { id: PROFILE.id, enabled: true }]]);
  expect(onChanged).toHaveBeenCalledWith({ ...PROFILE, agentWriteWorkouts: true });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: PROFILES_KEY });
  expect(access().writeProblem).toBeNull();

  act(() => {
    access().setWriteWorkouts(false);
  });
  await settle();
  expect(access().canWriteWorkouts).toBe(false);
  expect(sent).toEqual([
    ['set_agent_write_workouts', { id: PROFILE.id, enabled: true }],
    ['set_agent_write_workouts', { id: PROFILE.id, enabled: false }],
  ]);
  expect(onChanged).toHaveBeenCalledWith({ ...PROFILE, agentWriteWorkouts: false });
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(access().writeProblem).toBeNull();
});

test('a failed workout-write save says why and keeps the stored setting', async () => {
  mockIPC(() => throwValue({ kind: 'io', message: 'The write setting could not be saved.' }));
  const { access, onChanged } = await renderHook();
  act(() => {
    access().setWriteWorkouts(true);
  });
  await settle();
  expect(access().writeProblem).toBe('The write setting could not be saved.');
  expect(access().canWriteWorkouts).toBe(false);
  expect(onChanged).not.toHaveBeenCalled();
});

test('toggling route writes saves it for this profile and a failure keeps the stored setting', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    const { enabled } = args as { enabled: boolean };
    return { ...PROFILE, agentWriteRoutes: enabled };
  });
  const { access, onChanged, client } = await renderHook();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  expect(access().canWriteRoutes).toBe(false);

  act(() => {
    access().setWriteRoutes(true);
  });
  await settle();
  expect(access().canWriteRoutes).toBe(true);
  expect(sent).toEqual([['set_agent_write_routes', { id: PROFILE.id, enabled: true }]]);
  expect(onChanged).toHaveBeenCalledWith({ ...PROFILE, agentWriteRoutes: true });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: PROFILES_KEY });
  expect(access().routeWriteProblem).toBeNull();
  expect(access().canWriteWorkouts).toBe(false);
});

test('a failed route-write save says why and keeps the stored setting', async () => {
  mockIPC(() => throwValue({ kind: 'io', message: 'The route setting could not be saved.' }));
  const { access, onChanged } = await renderHook();
  act(() => {
    access().setWriteRoutes(true);
  });
  await settle();
  expect(access().routeWriteProblem).toBe('The route setting could not be saved.');
  expect(access().canWriteRoutes).toBe(false);
  expect(onChanged).not.toHaveBeenCalled();
});

test('switching profiles hides the previous profile errors', async () => {
  mockIPC(() => throwValue({ kind: 'io', message: 'Failed on profile A.' }));
  const OTHER_PROFILE: Profile = {
    ...PROFILE,
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Other',
    agentAccess: 'stats',
    agentWriteWorkouts: true,
  };
  let setCurrent: ((next: Profile) => void) | undefined;
  const latest: { access?: AgentAccessControl } = {};
  function Probe() {
    const [current, setProfile] = useState(PROFILE);
    setCurrent = setProfile;
    latest.access = useAgentAccess(current, vi.fn());
    return null;
  }
  await render(<Probe />);
  act(() => {
    latest.access?.choose('stats');
    latest.access?.setWriteWorkouts(true);
  });
  await settle();
  expect(latest.access?.problem).toBe('Failed on profile A.');
  expect(latest.access?.writeProblem).toBe('Failed on profile A.');

  act(() => {
    setCurrent?.(OTHER_PROFILE);
  });
  await settle();
  expect(latest.access?.level).toBe('stats');
  expect(latest.access?.canWriteWorkouts).toBe(true);
  expect(latest.access?.problem).toBeNull();
  expect(latest.access?.writeProblem).toBeNull();
});

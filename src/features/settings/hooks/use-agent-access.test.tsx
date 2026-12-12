import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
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

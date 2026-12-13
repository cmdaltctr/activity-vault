import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { AgentAccessSection } from './AgentAccessSection';

const OFF_PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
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

const STATS_PROFILE: Profile = {
  ...OFF_PROFILE,
  agentAccess: 'stats',
  sex: null,
  birthYear: null,
};

const APP_PATH = '/Applications/Activity Vault.app/Contents/MacOS/activity-vault';

test('hides MCP levels and setup instructions when AI integration is toggled off', async () => {
  mockIPC((cmd) => {
    if (cmd === 'app_info') return { version: '0.1.0', executablePath: APP_PATH };
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <AgentAccessSection profile={OFF_PROFILE} onChanged={vi.fn()} />,
  );
  await settle();

  expect(container.textContent).toContain('Enable AI integration');
  expect(container.textContent).not.toContain('Stats only');
  expect(container.textContent).not.toContain('Allow AI tools to manage workouts and calendar');
  expect(container.textContent).not.toContain('OpenCode');
  expect(container.textContent).not.toContain('Claude Code');
});

test('toggling AI integration on saves stats access, shows tabbed setup, and switches tabs', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'app_info') return { version: '0.1.0', executablePath: APP_PATH };
    if (cmd === 'set_agent_access') {
      const { level } = args as { level: Profile['agentAccess'] };
      return { ...OFF_PROFILE, agentAccess: level };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onChanged = vi.fn();
  const { container } = await render(
    <AgentAccessSection profile={OFF_PROFILE} onChanged={onChanged} />,
  );
  await settle();

  const toggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
  expect(toggle.checked).toBe(false);
  act(() => {
    toggle.click();
  });
  await settle();

  expect(sent).toContainEqual(['set_agent_access', { id: OFF_PROFILE.id, level: 'stats' }]);
  expect(onChanged).toHaveBeenCalledWith(STATS_PROFILE);
  expect(container.textContent).toContain('OpenCode');
  expect(container.textContent).toContain('"type": "local"');

  const claudeTab = [...container.querySelectorAll('button')].find((t) =>
    t.textContent.includes('Claude Code'),
  );
  expect(claudeTab).toBeDefined();
  act(() => {
    claudeTab?.click();
  });
  await settle();
  expect(container.textContent).toContain('claude mcp add --scope user --transport stdio');

  const othersTab = [...container.querySelectorAll('button')].find((t) =>
    t.textContent.includes('Others'),
  );
  expect(othersTab).toBeDefined();
  act(() => {
    othersTab?.click();
  });
  await settle();
  expect(container.textContent).toContain('mcpServers');

  act(() => {
    toggle.click();
  });
  await settle();
  expect(sent).toContainEqual(['set_agent_access', { id: OFF_PROFILE.id, level: 'off' }]);
});

test('shows the workout-write switch when AI integration is enabled and saves changes', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'app_info') return { version: '0.1.0', executablePath: APP_PATH };
    if (cmd === 'set_agent_write_workouts') {
      const { enabled } = args as { enabled: boolean };
      return { ...STATS_PROFILE, agentWriteWorkouts: enabled };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onChanged = vi.fn();
  const { container } = await render(
    <AgentAccessSection profile={STATS_PROFILE} onChanged={onChanged} />,
  );
  await settle();

  expect(container.textContent).toContain('Allow AI tools to manage workouts and calendar');
  const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(checkboxes).toHaveLength(3);
  const writeToggle = checkboxes[1];
  if (!writeToggle) throw new Error('workout-write switch did not render');
  expect(writeToggle.checked).toBe(false);

  act(() => {
    writeToggle.click();
  });
  await settle();

  expect(sent).toContainEqual([
    'set_agent_write_workouts',
    { id: STATS_PROFILE.id, enabled: true },
  ]);
  expect(onChanged).toHaveBeenCalledWith({ ...STATS_PROFILE, agentWriteWorkouts: true });
  expect(writeToggle.checked).toBe(true);
});

test('shows an error when saving workout-write access fails', async () => {
  mockIPC((cmd) => {
    if (cmd === 'app_info') return { version: '0.1.0', executablePath: APP_PATH };
    if (cmd === 'set_agent_write_workouts') {
      return throwValue({ kind: 'io', message: 'Could not save workout write access.' });
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onChanged = vi.fn();
  const { container } = await render(
    <AgentAccessSection profile={STATS_PROFILE} onChanged={onChanged} />,
  );
  await settle();

  const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const writeToggle = checkboxes[1];
  if (!writeToggle) throw new Error('workout-write switch did not render');
  act(() => {
    writeToggle.click();
  });
  await settle();

  expect(container.textContent).toContain('Could not save workout write access.');
  expect(writeToggle.checked).toBe(false);
  expect(onChanged).not.toHaveBeenCalled();
});

test('shows the route-write switch only when AI integration is on and saves changes', async () => {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'app_info') return { version: '0.1.0', executablePath: APP_PATH };
    if (cmd === 'set_agent_write_routes') {
      const { enabled } = args as { enabled: boolean };
      return { ...STATS_PROFILE, agentWriteRoutes: enabled };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const off = await render(<AgentAccessSection profile={OFF_PROFILE} onChanged={vi.fn()} />);
  await settle();
  expect(off.container.textContent).not.toContain('Allow AI tools to plan and save routes');
  off.unmount();

  const onChanged = vi.fn();
  const { container } = await render(
    <AgentAccessSection profile={STATS_PROFILE} onChanged={onChanged} />,
  );
  await settle();

  expect(container.textContent).toContain('Allow AI tools to plan and save routes');
  expect(container.textContent).toContain('FOSSGIS Valhalla');
  expect(container.textContent).toContain('Photon');
  expect(container.textContent).toContain('never change GPX or activity routes');
  const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(checkboxes).toHaveLength(3);
  const routeToggle = checkboxes[2];
  if (!routeToggle) throw new Error('route-write switch did not render');
  expect(routeToggle.checked).toBe(false);

  act(() => {
    routeToggle.click();
  });
  await settle();

  expect(sent).toContainEqual(['set_agent_write_routes', { id: STATS_PROFILE.id, enabled: true }]);
  expect(onChanged).toHaveBeenCalledWith({ ...STATS_PROFILE, agentWriteRoutes: true });
  expect(routeToggle.checked).toBe(true);
});

test('shows an error when saving route-write access fails', async () => {
  mockIPC((cmd) => {
    if (cmd === 'app_info') return { version: '0.1.0', executablePath: APP_PATH };
    if (cmd === 'set_agent_write_routes') {
      return throwValue({ kind: 'io', message: 'Could not save route write access.' });
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onChanged = vi.fn();
  const { container } = await render(
    <AgentAccessSection profile={STATS_PROFILE} onChanged={onChanged} />,
  );
  await settle();

  const routeToggle = [
    ...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ][2];
  if (!routeToggle) throw new Error('route-write switch did not render');
  act(() => {
    routeToggle.click();
  });
  await settle();

  expect(container.textContent).toContain('Could not save route write access.');
  expect(routeToggle.checked).toBe(false);
  expect(onChanged).not.toHaveBeenCalled();
});

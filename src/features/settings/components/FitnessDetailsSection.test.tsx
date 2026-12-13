import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { FitnessDetailsSection } from './FitnessDetailsSection';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alex',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: 1990,
  watches: [],
};

test('choosing a sex saves it with the stored birth year and reports the saved profile', async () => {
  const sent: unknown[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'set_fitness_details') {
      sent.push(args);
      const { sex, birthYear } = args as { sex: Profile['sex']; birthYear: number | null };
      return { ...PROFILE, sex, birthYear };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const onChanged = vi.fn();
  const { container } = await render(
    <FitnessDetailsSection profile={PROFILE} onChanged={onChanged} />,
  );
  const select = container.querySelector<HTMLSelectElement>('select');
  if (select !== null) {
    act(() => {
      select.value = 'female';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  } else {
    const trigger = [...container.querySelectorAll<HTMLElement>('button')].find((b) =>
      b.textContent.includes('Not set'),
    );
    if (trigger === undefined) throw new Error('no Sex selector');
    act(() => {
      trigger.click();
    });
    await settle();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (o) => o.textContent.trim() === 'Female',
    );
    if (option === undefined) throw new Error('no Female option');
    act(() => {
      option.click();
    });
  }
  await settle();
  expect(sent).toEqual([{ id: PROFILE.id, sex: 'female', birthYear: 1990 }]);
  expect(onChanged).toHaveBeenCalledWith({ ...PROFILE, sex: 'female' });
});

test('shows why a save failed', async () => {
  mockIPC(() =>
    throwValue({ kind: 'invalid_input', message: 'Enter a birth year between 1900 and 2026.' }),
  );
  const { container } = await render(
    <FitnessDetailsSection profile={{ ...PROFILE, sex: 'male' }} onChanged={vi.fn()} />,
  );
  const clear = container.querySelector<HTMLElement>('button[aria-label*="lear"]');
  if (clear === null) throw new Error('no clear button');
  act(() => {
    clear.click();
  });
  await settle();
  expect(container.textContent).toContain('Enter a birth year between 1900 and 2026.');
});

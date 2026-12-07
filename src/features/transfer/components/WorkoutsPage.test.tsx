import { Decoder, Stream } from '@garmin/fitsdk';
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { WorkoutsPage } from './WorkoutsPage';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Me',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  watches: [{ unitId: 3_900_000_001, model: 'fenix 3 HR', autoBackup: false }],
};

const MOUNTED: WatchStatus = {
  unitId: 3_900_000_001,
  model: 'fenix 3 HR',
  ownerId: PROFILE.id,
  newFiles: 0,
};

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('shows "Plug in your watch" and disables send when unmounted', async () => {
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  expect(container.textContent).toContain('Plug in your watch');
  const sendBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Send to watch',
  );
  expect(sendBtn?.getAttribute('aria-disabled')).toBe('true');
});

test('enforces the 20-step FIT workout limit and sends valid workouts cleanly', async () => {
  const sent: Array<{ cmd: string; args: { unitId: number; name: string; bytes: number[] } }> = [];
  mockIPC((cmd, args) => {
    if (cmd === 'send_workout_to_watch') {
      sent.push({ cmd, args: args as { unitId: number; name: string; bytes: number[] } });
      return { written: [{ originalName: '4x400', watchName: '4X400.FIT', bytes: 180 }] };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} />);
  await settle();

  const sendBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Send to watch',
  );
  expect(container.textContent).toContain('5 / 20 FIT steps');
  expect(sendBtn?.getAttribute('aria-disabled')).not.toBe('true');

  // Add 6 more repeat blocks: 5 + 6 * 3 = 23 steps -> over 20-step limit.
  const addBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Add interval block',
  );
  for (let i = 0; i < 6; i += 1) {
    act(() => {
      addBtn?.click();
    });
  }
  await settle();
  expect(container.textContent).toContain('23 / 20 FIT steps');
  expect(container.textContent).toContain('at most 20 steps');
  expect(sendBtn?.getAttribute('aria-disabled')).toBe('true');

  // Remove the extra repeat block back to 20 steps (5 + 5*3 = 20) and send.
  const removeBtns = [...container.querySelectorAll('button')].filter(
    (b) => b.textContent === 'Remove block',
  );
  act(() => {
    removeBtns[0]?.click();
  });
  await settle();
  expect(container.textContent).toContain('20 / 20 FIT steps');
  expect(sendBtn?.getAttribute('aria-disabled')).not.toBe('true');

  act(() => {
    sendBtn?.click();
  });
  await settle();

  expect(sent).toHaveLength(1);
  expect(sent[0]?.args.name).toBe('4x400');
  const decoder = new Decoder(Stream.fromByteArray(Uint8Array.from(sent[0]?.args.bytes ?? [])));
  expect(decoder.checkIntegrity()).toBe(true);
  expect(container.textContent).toContain('Eject the watch cleanly from Finder');
}, 15_000);

import { Decoder, Stream } from '@garmin/fitsdk';
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CalendarEntry } from '../../../ipc/bindings/CalendarEntry';
import type { GarminWorkoutStep } from '../../../ipc/bindings/GarminWorkoutStep';
import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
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

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find((b) => b.textContent === label);
}

function findInputByLabel(container: HTMLElement, labelText: string): HTMLInputElement {
  const label = [...container.querySelectorAll('label')].find((el) =>
    el.textContent.includes(labelText),
  );
  const forId = label?.getAttribute('for');
  const input = forId ? document.getElementById(forId) : null;
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`Could not find input for label "${labelText}"`);
  }
  return input;
}

function setInputValue(input: HTMLInputElement, value: string, blur = false): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (blur) {
    act(() => {
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
  }
}

function makeSavedTemplate(input: SaveWorkoutTemplateInput, id = 'tpl-001'): SavedWorkoutTemplate {
  return {
    id,
    name: input.name,
    sport: input.sport,
    blocks: input.blocks,
    serialNumber: 42,
    timeCreated: 1_100_000_000,
    updatedAt: 1_765_000_000,
  };
}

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

test('saves a workout template, schedules it on the chosen date, invalidates calendar cache and opens Calendar', async () => {
  const savedInputs: SaveWorkoutTemplateInput[] = [];
  const entryInputs: SetCalendarEntryInput[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'save_workout_template') {
      const { input } = args as { input: SaveWorkoutTemplateInput };
      savedInputs.push(input);
      return makeSavedTemplate(input, 'tpl-scheduled-1');
    }
    if (cmd === 'set_calendar_entry') {
      const { input } = args as { input: SetCalendarEntryInput };
      entryInputs.push(input);
      const entry: CalendarEntry = {
        id: 'entry-1',
        templateId: input.templateId,
        date: input.date,
      };
      return entry;
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onOpenCalendar = vi.fn();
  const { container, client } = await render(
    <WorkoutsPage profile={PROFILE} mountedWatches={[]} onOpenCalendar={onOpenCalendar} />,
  );
  await settle();
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

  setInputValue(findInputByLabel(container, 'Workout name'), 'Tempo 5k');
  setInputValue(findInputByLabel(container, 'Schedule date'), '2026-12-15', true);
  await settle();

  const saveAndScheduleBtn = findButton(container, 'Save and schedule');
  expect(saveAndScheduleBtn).toBeDefined();
  expect(saveAndScheduleBtn?.getAttribute('aria-disabled')).not.toBe('true');

  act(() => {
    saveAndScheduleBtn?.click();
  });
  await settle();

  expect(savedInputs).toHaveLength(1);
  expect(savedInputs[0]).toMatchObject({
    id: null,
    name: 'Tempo 5k',
    sport: 'running',
  });
  expect(savedInputs[0]?.blocks.length).toBeGreaterThan(0);

  expect(entryInputs).toHaveLength(1);
  expect(entryInputs[0]).toEqual({
    id: null,
    templateId: 'tpl-scheduled-1',
    date: '2026-12-15',
  });

  expect(invalidateSpy).toHaveBeenCalledWith({
    queryKey: ['profile', PROFILE.id, 'calendar'],
  });
  expect(container.textContent).toContain('Tempo 5k');
  expect(container.textContent).toContain('2026-12-15');

  const openCalendarBtn = findButton(container, 'Open Calendar');
  expect(openCalendarBtn).toBeDefined();
  act(() => {
    openCalendarBtn?.click();
  });
  expect(onOpenCalendar).toHaveBeenCalledTimes(1);
});

test('saves a workout template without scheduling when Save template is clicked', async () => {
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return [];
    calls.push(cmd);
    if (cmd === 'save_workout_template') {
      const { input } = args as { input: SaveWorkoutTemplateInput };
      return makeSavedTemplate(input, 'tpl-only-1');
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container, client } = await render(
    <WorkoutsPage profile={PROFILE} mountedWatches={[]} />,
  );
  await settle();
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

  const saveTemplateBtn = findButton(container, 'Save template');
  expect(saveTemplateBtn).toBeDefined();
  act(() => {
    saveTemplateBtn?.click();
  });
  await settle();

  expect(calls).toEqual(['save_workout_template']);
  expect(invalidateSpy).toHaveBeenCalledWith({
    queryKey: ['profile', PROFILE.id, 'calendar'],
  });
  expect(container.textContent).toContain('4x400');
  expect(findButton(container, 'Open Calendar')).toBeUndefined();
});

test('disables save and schedule actions cleanly on invalid workout or invalid date without calling IPC', async () => {
  const calls: string[] = [];
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return [];
    calls.push(cmd);
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  const nameInput = findInputByLabel(container, 'Workout name');
  const dateInput = findInputByLabel(container, 'Schedule date');

  // Empty workout name disables both save buttons.
  setInputValue(nameInput, '');
  await settle();
  expect(findButton(container, 'Save and schedule')?.getAttribute('aria-disabled')).toBe('true');
  expect(findButton(container, 'Save template')?.getAttribute('aria-disabled')).toBe('true');

  act(() => {
    findButton(container, 'Save and schedule')?.click();
    findButton(container, 'Save template')?.click();
  });
  await settle();
  expect(calls).toHaveLength(0);

  // Restore valid name, then exceed 20 steps -> disables both save buttons.
  setInputValue(nameInput, '4x400');
  const addBtn = findButton(container, 'Add interval block');
  for (let i = 0; i < 6; i += 1) {
    act(() => {
      addBtn?.click();
    });
  }
  await settle();
  expect(findButton(container, 'Save and schedule')?.getAttribute('aria-disabled')).toBe('true');
  expect(findButton(container, 'Save template')?.getAttribute('aria-disabled')).toBe('true');

  // Remove extra block back to 20 steps -> valid again.
  const removeBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Remove block',
  );
  act(() => {
    removeBtn?.click();
  });
  await settle();
  expect(findButton(container, 'Save and schedule')?.getAttribute('aria-disabled')).not.toBe(
    'true',
  );

  // Nonexistent calendar date disables Save and schedule while keeping Save template enabled.
  setInputValue(dateInput, '2026-02-30', true);
  await settle();
  expect(findButton(container, 'Save and schedule')?.getAttribute('aria-disabled')).toBe('true');
  expect(findButton(container, 'Save template')?.getAttribute('aria-disabled')).not.toBe('true');

  act(() => {
    findButton(container, 'Save and schedule')?.click();
  });
  await settle();
  expect(calls).toHaveLength(0);

  // Empty date also disables Save and schedule.
  setInputValue(dateInput, '', true);
  await settle();
  expect(findButton(container, 'Save and schedule')?.getAttribute('aria-disabled')).toBe('true');
  act(() => {
    findButton(container, 'Save and schedule')?.click();
  });
  await settle();
  expect(calls).toHaveLength(0);
});

test('shows an error banner when saving a template or scheduling fails via IPC', async () => {
  let failOn: 'save' | 'schedule' = 'save';
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return [];
    calls.push(cmd);
    if (cmd === 'save_workout_template') {
      if (failOn === 'save') {
        return throwValue({ kind: 'invalid_input', message: 'Could not write training calendar.' });
      }
      const { input } = args as { input: SaveWorkoutTemplateInput };
      return makeSavedTemplate(input, 'tpl-partial-1');
    }
    if (cmd === 'set_calendar_entry') {
      return throwValue({ kind: 'internal', message: 'Disk full while scheduling.' });
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  act(() => {
    findButton(container, 'Save and schedule')?.click();
  });
  await settle();
  expect(calls).toEqual(['save_workout_template']);
  expect(container.textContent).toContain('Could not write training calendar.');

  failOn = 'schedule';
  act(() => {
    findButton(container, 'Save and schedule')?.click();
  });
  await settle();
  expect(calls).toEqual(['save_workout_template', 'save_workout_template', 'set_calendar_entry']);
  expect(container.textContent).toContain('Disk full while scheduling.');
});

function garminStep(overrides: Partial<GarminWorkoutStep>): GarminWorkoutStep {
  return {
    kind: 'step',
    stepType: 'interval',
    endCondition: 'time',
    endValue: 60,
    targetType: 'no.target',
    targetLow: null,
    targetHigh: null,
    iterations: null,
    steps: [],
    ...overrides,
  };
}

const IMPORTED: ImportedWorkoutRow[] = [
  {
    workoutKey: 'w-1',
    name: 'Hill 8x400',
    sport: 'running',
    description: null,
    estimatedDurationS: 2700,
    estimatedDistanceM: 7200,
    updatedDate: null,
    steps: [
      garminStep({ stepType: 'warmup', endValue: 900 }),
      garminStep({
        kind: 'repeat',
        stepType: 'repeat',
        iterations: 8,
        steps: [
          garminStep({ endCondition: 'distance', endValue: 400 }),
          garminStep({ stepType: 'recovery', endValue: 90 }),
        ],
      }),
      garminStep({ stepType: 'cooldown', endCondition: 'lap.button', endValue: null }),
    ],
  },
  {
    workoutKey: 'w-2',
    name: 'Easy',
    sport: null,
    description: null,
    estimatedDurationS: null,
    estimatedDistanceM: null,
    updatedDate: null,
    steps: [garminStep({ endValue: 1800 }), garminStep({ stepType: 'recovery', endValue: 60 })],
  },
];

test('loads an imported Garmin Connect workout into the builder and lists what changed', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return IMPORTED;
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  expect(container.textContent).toContain('Imported from Garmin Connect');
  expect(container.textContent).toContain('Running · 45:00 · 7.2 km');
  expect(container.textContent).toContain('– · – · –');
  const loadButtons = [...container.querySelectorAll('button')].filter(
    (b) => b.textContent === 'Load into builder',
  );
  expect(loadButtons).toHaveLength(2);

  act(() => {
    loadButtons[0]?.click();
  });
  await settle();
  expect(findInputByLabel(container, 'Workout name').value).toBe('Hill 8x400');
  expect(findInputByLabel(container, 'Repeats').value).toBe('8');
  expect(container.textContent).toContain('5 / 20 FIT steps');
  expect(container.textContent).toContain('Loaded "Hill 8x400" into the builder with changes');
  expect(container.textContent).toContain('Step 3 ends when you press Lap');

  act(() => {
    findButton(container, 'Add interval block')?.click();
  });
  await settle();
  expect(container.textContent).toContain('8 / 20 FIT steps');

  act(() => {
    loadButtons[1]?.click();
  });
  await settle();
  expect(findInputByLabel(container, 'Workout name').value).toBe('Easy');
  expect(container.textContent).toContain('Loaded "Easy" into the builder');
  expect(container.textContent).toContain('Check the steps below');
});

test('hides the imported section when there are no Garmin Connect workouts', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return [];
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();
  expect(container.textContent).not.toContain('Imported from Garmin Connect');
});

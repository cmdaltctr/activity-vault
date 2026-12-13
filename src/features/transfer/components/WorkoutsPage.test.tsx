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
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [{ unitId: 3_900_000_001, model: 'fenix 3 HR', autoBackup: false }],
};

const MOUNTED: WatchStatus = {
  unitId: 3_900_000_001,
  model: 'fenix 3 HR',
  ownerId: PROFILE.id,
  newFiles: 0,
  newMonitoringFiles: 0,
};

interface DecodedStep {
  wktStepName?: string;
  notes?: string;
  intensity?: string;
  durationType?: string;
  durationValue?: number;
  targetType?: string;
  targetValue?: number;
  customTargetValueLow?: number;
  customTargetValueHigh?: number;
}

function decodeWorkout(bytes: number[]) {
  const decoder = new Decoder(Stream.fromByteArray(Uint8Array.from(bytes)));
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages } = decoder.read() as {
    messages: { workoutMesgs?: { wktName?: string }[]; workoutStepMesgs?: DecodedStep[] };
  };
  return { name: messages.workoutMesgs?.[0]?.wktName, steps: messages.workoutStepMesgs ?? [] };
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll('button')].find(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label,
  );
}

function isDisabled(button: HTMLElement | undefined): boolean {
  return (
    button?.getAttribute('aria-disabled') === 'true' || button?.hasAttribute('disabled') === true
  );
}

function labelFor(container: HTMLElement, labelText: string): HTMLLabelElement {
  const labels = [...container.querySelectorAll('label')];
  const label =
    labels.find((el) => el.textContent.trim() === labelText) ??
    labels.find((el) => el.textContent.startsWith(labelText));
  if (label === undefined) throw new Error(`No label "${labelText}"`);
  return label;
}

function findInputByLabel(container: HTMLElement, labelText: string): HTMLInputElement {
  const forId = labelFor(container, labelText).getAttribute('for');
  const input = forId === null ? null : document.getElementById(forId);
  if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLTextAreaElement)) {
    throw new Error(`Could not find input for label "${labelText}"`);
  }
  return input as HTMLInputElement;
}

function setInputValue(input: HTMLInputElement, value: string, blur = false): void {
  const proto = Object.getPrototypeOf(input) as object;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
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

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('Nothing to click');
  act(() => {
    element.click();
  });
  await settle();
}

/** Opens a card's "..." menu and picks an item. */
async function chooseMenu(container: HTMLElement, menu: string, item: string): Promise<void> {
  const trigger = findButton(container, menu);
  await click(trigger);
  const menuId = trigger?.getAttribute('aria-controls') ?? '';
  const list = document.getElementById(menuId);
  const option = [...(list ?? document).querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (el) => el.textContent.trim() === item,
  );
  await click(option);
}

/** Opens the Selector labelled `labelText` and picks `optionText`. */
async function chooseOption(container: HTMLElement, labelText: string, optionText: string) {
  const label = labelFor(container, labelText);
  const trigger = [...container.querySelectorAll<HTMLElement>('[role="combobox"]')].find((el) =>
    (el.getAttribute('aria-labelledby') ?? '').split(' ').includes(label.id),
  );
  await click(trigger);
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent.trim().startsWith(optionText),
  );
  await click(option);
}

function overviewLabel(container: HTMLElement): string {
  return (
    container.querySelector('[data-workout-overview]')?.getAttribute('aria-label') ?? 'no overview'
  );
}

function makeSavedTemplate(input: SaveWorkoutTemplateInput, id = 'tpl-001'): SavedWorkoutTemplate {
  return {
    id,
    name: input.name,
    sport: input.sport,
    notes: input.notes,
    blocks: input.blocks,
    serialNumber: 42,
    timeCreated: 1_100_000_000,
    updatedAt: 1_765_000_000,
  };
}

function mockSend(sent: number[][]) {
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') return { version: 2, templates: [], entries: [] };
    if (cmd === 'send_workout_to_watch') {
      sent.push((args as { bytes: number[] }).bytes);
      return { written: [{ originalName: 'Run Workout', watchName: 'RUN.FIT', bytes: 180 }] };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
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
  expect(isDisabled(findButton(container, 'Send to watch'))).toBe(true);
});

test('starts like Garmin Connect and adds steps and repeats up to 20 FIT steps', async () => {
  mockSend([]);
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} />);
  await settle();

  expect(findInputByLabel(container, 'Workout name').value).toBe('Run Workout');
  expect(container.textContent).toContain('3 / 20 FIT steps');
  expect(overviewLabel(container)).toBe(
    'Workout overview: Warm up, Lap Button Press; Run, 1.00 km; Cool down, Lap Button Press',
  );

  await click(findButton(container, 'Add Repeat'));
  expect(container.textContent).toContain('6 / 20 FIT steps');
  expect(container.textContent).toContain('Repeat');
  expect(findInputByLabel(container, 'Repeat 4 count').value).toBe('2');

  await click(findButton(container, 'Add Step'));
  expect(container.textContent).toContain('7 / 20 FIT steps');
  expect(findButton(container, 'Close step 5')?.getAttribute('aria-expanded')).toBe('true');
  await click(findButton(container, 'Done'));
  expect(findButton(container, 'Done')).toBeUndefined();
  expect(findButton(container, 'Edit step 5')?.getAttribute('aria-expanded')).toBe('false');

  for (let i = 0; i < 4; i += 1) await click(findButton(container, 'Add Repeat'));
  expect(container.textContent).toContain('19 / 20 FIT steps');
  expect(isDisabled(findButton(container, 'Add Repeat'))).toBe(true);
  expect(container.textContent).toContain('A workout has at most 20 steps.');

  await click(findButton(container, 'Add step'));
  expect(container.textContent).toContain('20 / 20 FIT steps');
  expect(isDisabled(findButton(container, 'Add Step'))).toBe(true);
  expect(isDisabled(findButton(container, 'Add step'))).toBe(true);
  await click(findButton(container, 'Add Step'));
  expect(container.textContent).toContain('20 / 20 FIT steps');
  expect(isDisabled(findButton(container, 'Send to watch'))).toBe(false);
}, 20_000);

test('edits duration and target, reorders, and sends the edited workout', async () => {
  const sent: number[][] = [];
  mockSend(sent);
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} />);
  await settle();

  await click(findButton(container, 'Edit step 2'));
  await chooseOption(container, 'Target type', 'Pace');
  expect(findInputByLabel(container, 'Pace from').value).toBe('5:30');
  expect(findInputByLabel(container, 'Pace to').value).toBe('6:00');
  setInputValue(findInputByLabel(container, 'Notes'), 'Keep it easy');
  await click(findButton(container, 'Done'));
  expect(container.textContent).toContain('5:45 /km (5:30-6:00 /km)');
  expect(container.textContent).toContain('5:45Est Time');

  await click(findButton(container, 'Add Repeat'));
  await chooseMenu(container, 'Step 3 options', 'Move down');
  expect(overviewLabel(container)).toBe(
    'Workout overview: Warm up, Lap Button Press; Run, 1.00 km; Run, 400 m; Recover, 2:00; ' +
      'Run, 400 m; Recover, 2:00; Cool down, Lap Button Press',
  );

  await click(findButton(container, 'Edit step 3.2'));
  await chooseOption(container, 'Duration type', 'Heart Rate');
  await chooseOption(container, 'Heart rate is', 'Below');
  setInputValue(findInputByLabel(container, 'Heart rate'), '0', true);
  await settle();
  expect(container.textContent).toContain('0 is not within permissible limits');
  expect(isDisabled(findButton(container, 'Done'))).toBe(true);
  expect(isDisabled(findButton(container, 'Send to watch'))).toBe(true);
  expect(isDisabled(findButton(container, 'Save template'))).toBe(true);
  setInputValue(findInputByLabel(container, 'Heart rate'), '120', true);
  await settle();
  await click(findButton(container, 'Done'));
  expect(container.textContent).toContain('Below 120 bpm');

  await click(findButton(container, 'Send to watch'));
  expect(sent).toHaveLength(1);
  const decoded = decodeWorkout(sent[0] ?? []);
  expect(decoded.name).toBe('Run Workout');
  expect(decoded.steps.map((s) => [s.intensity, s.wktStepName])).toEqual([
    ['warmup', 'Warm up'],
    ['active', 'Run'],
    ['active', 'Run'],
    ['recovery', 'Recover'],
    [undefined, undefined],
    ['cooldown', 'Cool down'],
  ]);
  expect(decoded.steps[1]).toMatchObject({
    notes: 'Keep it easy',
    targetType: 'speed',
    customTargetValueLow: 2778,
    customTargetValueHigh: 3030,
  });
  expect(decoded.steps[3]).toMatchObject({ durationType: 'hrLessThan', durationValue: 220 });
  expect(decoded.steps[4]).toMatchObject({ durationType: 'repeatUntilStepsCmplt', targetValue: 2 });
  expect(container.textContent).toContain('Eject the watch cleanly from Finder');
}, 20_000);

test('Reset puts the step back as it was when editing started, even with a bad value', async () => {
  mockSend([]);
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} />);
  await settle();

  await click(findButton(container, 'Edit step 1'));
  expect(isDisabled(findButton(container, 'Reset'))).toBe(true);
  setInputValue(findInputByLabel(container, 'Notes'), 'Easy jog');
  await chooseOption(container, 'Duration type', 'Heart Rate');
  setInputValue(findInputByLabel(container, 'Heart rate'), '0', true);
  await settle();
  expect(isDisabled(findButton(container, 'Done'))).toBe(true);
  expect(isDisabled(findButton(container, 'Reset'))).toBe(false);

  await click(findButton(container, 'Reset'));
  expect(findInputByLabel(container, 'Notes').value).toBe('');
  expect(container.textContent).not.toContain('permissible limits');
  expect(isDisabled(findButton(container, 'Reset'))).toBe(true);
  await click(findButton(container, 'Done'));
  expect(overviewLabel(container)).toContain('Warm up, Lap Button Press');
}, 20_000);

test('the chevron opens one step at a time, and the menu no longer has Edit', async () => {
  mockSend([]);
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} />);
  await settle();

  const trigger = findButton(container, 'Step 2 options');
  await click(trigger);
  const list = document.getElementById(trigger?.getAttribute('aria-controls') ?? '');
  const items = [...(list ?? document).querySelectorAll('[role="menuitem"]')].map((el) =>
    el.textContent.trim(),
  );
  expect(items).toEqual(['Duplicate', 'Move up', 'Move down', 'Delete']);

  await click(findButton(container, 'Edit step 2'));
  expect(findInputByLabel(container, 'Notes')).toBeDefined();
  await click(findButton(container, 'Edit step 3'));
  expect(findButton(container, 'Close step 3')).toBeDefined();
  expect(findButton(container, 'Close step 2')).toBeUndefined();
  await click(findButton(container, 'Close step 3'));
  expect(findButton(container, 'Done')).toBeUndefined();
}, 20_000);

test('duplicates and deletes steps and repeats', async () => {
  mockSend([]);
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  await chooseMenu(container, 'Step 2 options', 'Duplicate');
  expect(container.textContent).toContain('4 / 20 FIT steps');
  await chooseMenu(container, 'Step 1 options', 'Delete');
  expect(overviewLabel(container)).toBe(
    'Workout overview: Run, 1.00 km; Run, 1.00 km; Cool down, Lap Button Press',
  );
  await click(findButton(container, 'Add Repeat'));
  await chooseMenu(container, 'Repeat 4 options', 'Duplicate');
  expect(container.textContent).toContain('9 / 20 FIT steps');
  await chooseMenu(container, 'Step 5.1 options', 'Delete');
  await chooseMenu(container, 'Step 5.1 options', 'Delete');
  expect(container.textContent).toContain('6 / 20 FIT steps');
});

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
  setInputValue(findInputByLabel(container, 'Workout notes'), 'Flat route');
  setInputValue(findInputByLabel(container, 'Schedule date'), '2026-12-15', true);
  await settle();
  expect(container.textContent).toContain('10/512');

  const saveAndScheduleBtn = findButton(container, 'Save and schedule');
  expect(isDisabled(saveAndScheduleBtn)).toBe(false);
  await click(saveAndScheduleBtn);

  expect(savedInputs).toHaveLength(1);
  expect(savedInputs[0]).toMatchObject({
    id: null,
    name: 'Tempo 5k',
    sport: 'running',
    notes: 'Flat route',
  });
  expect(savedInputs[0]?.blocks).toHaveLength(3);
  expect(entryInputs).toEqual([
    {
      id: null,
      templateId: 'tpl-scheduled-1',
      date: '2026-12-15',
      routeId: null,
      clearRoute: false,
    },
  ]);
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['profile', PROFILE.id, 'calendar'] });
  expect(container.textContent).toContain('2026-12-15');

  await click(findButton(container, 'Open Calendar'));
  expect(onOpenCalendar).toHaveBeenCalledTimes(1);
});

test('saves a workout template without scheduling when Save template is clicked', async () => {
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') return { version: 2, templates: [], entries: [] };
    if (cmd === 'list_saved_routes') return [];
    calls.push(cmd);
    if (cmd === 'save_workout_template') {
      const { input } = args as { input: SaveWorkoutTemplateInput };
      return makeSavedTemplate(input, 'tpl-only-1');
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  await click(findButton(container, 'Save template'));
  expect(calls).toEqual(['save_workout_template']);
  expect(container.textContent).toContain('Saved "Run Workout" to your workout templates');
  expect(findButton(container, 'Open Calendar')).toBeUndefined();
});

test('disables save actions on an invalid name or date without calling IPC', async () => {
  const calls: string[] = [];
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') return { version: 2, templates: [], entries: [] };
    if (cmd === 'list_saved_routes') return [];
    calls.push(cmd);
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  setInputValue(findInputByLabel(container, 'Workout name'), '');
  await settle();
  expect(isDisabled(findButton(container, 'Save and schedule'))).toBe(true);
  expect(isDisabled(findButton(container, 'Save template'))).toBe(true);
  await click(findButton(container, 'Save template'));
  expect(calls).toHaveLength(0);

  setInputValue(findInputByLabel(container, 'Workout name'), 'Easy');
  setInputValue(findInputByLabel(container, 'Schedule date'), '2026-02-30', true);
  await settle();
  expect(isDisabled(findButton(container, 'Save and schedule'))).toBe(true);
  expect(isDisabled(findButton(container, 'Save template'))).toBe(false);
  await click(findButton(container, 'Save and schedule'));
  expect(calls).toHaveLength(0);
});

test('shows an error banner when saving a template or scheduling fails via IPC', async () => {
  let failOn: 'save' | 'schedule' = 'save';
  const calls: string[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') return { version: 2, templates: [], entries: [] };
    if (cmd === 'list_saved_routes') return [];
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

  await click(findButton(container, 'Save and schedule'));
  expect(calls).toEqual(['save_workout_template']);
  expect(container.textContent).toContain('Could not write training calendar.');

  failOn = 'schedule';
  await click(findButton(container, 'Save and schedule'));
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
          garminStep({ stepType: 'rest', endValue: 30 }),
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
    steps: [
      garminStep({ endValue: 1800, endCondition: 'heart.rate' }),
      garminStep({ stepType: 'recovery', endValue: 60 }),
    ],
  },
];

test('loads an imported Garmin Connect workout step for step and lists what changed', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return IMPORTED;
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  expect(container.textContent).toContain('Imported from Garmin Connect');
  expect(container.textContent).toContain('Running · 45:00 · 7.2 km');
  const loadButtons = [...container.querySelectorAll('button')].filter(
    (b) => b.textContent === 'Load into builder',
  );
  expect(loadButtons).toHaveLength(2);

  await click(loadButtons[0]);
  expect(findInputByLabel(container, 'Workout name').value).toBe('Hill 8x400');
  expect(findInputByLabel(container, 'Repeat 2 count').value).toBe('8');
  expect(container.textContent).toContain('6 / 20 FIT steps');
  expect(container.textContent).toContain('Loaded "Hill 8x400" into the builder');
  expect(container.textContent).toContain('Check the steps below');
  expect(container.textContent).toContain('Lap Button Press');
  expect(overviewLabel(container)).toContain('Run, 400 m; Recover, 1:30; Rest, 0:30; Run, 400 m');

  await click(loadButtons[1]);
  expect(findInputByLabel(container, 'Workout name').value).toBe('Easy');
  expect(container.textContent).toContain('Loaded "Easy" into the builder with changes');
  expect(container.textContent).toContain('ends when you press Lap');
});

test('hides the imported section when there are no Garmin Connect workouts', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') return { version: 2, templates: [], entries: [] };
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();
  expect(container.textContent).not.toContain('Imported from Garmin Connect');
  expect(container.textContent).not.toContain('Saved workouts');
});

test('loads a saved workout, updates it in place, and resets to a new workout', async () => {
  const savedTemplate: SavedWorkoutTemplate = {
    id: 'tpl-z2-walk',
    name: 'Z2 Chill Walk',
    sport: 'walking',
    notes: 'Easy conversational walk',
    blocks: [
      {
        kind: 'step',
        stepType: 'active',
        notes: 'Zone 2',
        duration: { kind: 'time', seconds: 1800 },
        target: { kind: 'heart_rate_zone', zone: 2 },
      },
    ],
    serialNumber: 99,
    timeCreated: 1_100_000_000,
    updatedAt: 1_765_000_500,
  };
  const savedInputs: SaveWorkoutTemplateInput[] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') {
      return {
        version: 2,
        templates: [savedTemplate],
        entries: [{ id: 'ent-1', templateId: savedTemplate.id, date: '2026-12-15' }],
      };
    }
    if (cmd === 'save_workout_template') {
      const { input } = args as { input: SaveWorkoutTemplateInput };
      savedInputs.push(input);
      return makeSavedTemplate(input, input.id ?? 'tpl-new');
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  expect(container.textContent).toContain('Saved workouts');
  expect(container.textContent).toContain('Z2 Chill Walk');
  expect(container.textContent).toContain('Walking · 30:00 · 1 step · 1 scheduled');

  await click(findButton(container, 'Load into builder'));
  expect(findInputByLabel(container, 'Workout name').value).toBe('Z2 Chill Walk');
  expect(findInputByLabel(container, 'Workout notes').value).toBe('Easy conversational walk');
  expect(container.textContent).toContain('Editing "Z2 Chill Walk"');

  setInputValue(findInputByLabel(container, 'Workout name'), 'Z2 Brisk Walk');
  await settle();
  await click(findButton(container, 'Update template'));

  expect(savedInputs).toHaveLength(1);
  expect(savedInputs[0]).toMatchObject({ id: 'tpl-z2-walk', name: 'Z2 Brisk Walk' });
  expect(container.textContent).toContain('Updated "Z2 Brisk Walk" in your workout templates');
  expect(container.textContent).toContain('Editing "Z2 Brisk Walk"');

  await click(findButton(container, 'New workout'));
  expect(findInputByLabel(container, 'Workout name').value).toBe('Run Workout');
  expect(container.textContent).not.toContain('Editing "Z2 Brisk Walk"');

  await click(findButton(container, 'Save template'));
  expect(savedInputs).toHaveLength(2);
  expect(savedInputs[1]).toMatchObject({ id: null, name: 'Run Workout' });
});

test('auto-loads initialTemplateId into editing mode when opened from Calendar', async () => {
  const savedTemplate: SavedWorkoutTemplate = {
    id: 'tpl-from-cal',
    name: 'Long Z2 Walk',
    sport: 'walking',
    notes: 'Relaxed base walk',
    blocks: [
      {
        kind: 'step',
        stepType: 'active',
        notes: 'Zone 2',
        duration: { kind: 'time', seconds: 2400 },
        target: { kind: 'heart_rate_zone', zone: 2 },
      },
    ],
    serialNumber: 120,
    timeCreated: 1_100_000_000,
    updatedAt: 1_765_000_600,
  };
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return [];
    if (cmd === 'get_training_calendar') {
      return { version: 2, templates: [savedTemplate], entries: [] };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <WorkoutsPage profile={PROFILE} mountedWatches={[]} initialTemplateId="tpl-from-cal" />,
  );
  await settle();

  expect(findInputByLabel(container, 'Workout name').value).toBe('Long Z2 Walk');
  expect(findInputByLabel(container, 'Workout notes').value).toBe('Relaxed base walk');
  expect(container.textContent).toContain('Editing "Long Z2 Walk"');
});

// The template the Workouts page edits: a new workout becomes the edited template once saved, so
// saving or scheduling again updates it; deleting the edited template leaves an unsaved draft
// whose route picker shows what the next save stores (ADR-025).
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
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
  watches: [],
};

const PARK: SavedRouteSummary = {
  id: 'route-park',
  name: 'Park Loop',
  sport: 'walking',
  notes: '',
  source: 'manual',
  distanceM: 1400,
  ascentM: null,
  descentM: null,
  pointCount: 3,
  updatedAt: 1_797_000_000,
};

const TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-walk',
  name: 'Z2 Walk',
  sport: 'walking',
  notes: '',
  blocks: [
    {
      kind: 'step',
      stepType: 'active',
      notes: '',
      duration: { kind: 'time', seconds: 1800 },
      target: { kind: 'open' },
    },
  ],
  serialNumber: 7,
  timeCreated: 1_100_000_000,
  updatedAt: 1_797_000_000,
  routeId: PARK.id,
};

interface Ipc {
  saved: SaveWorkoutTemplateInput[];
  entries: SetCalendarEntryInput[];
}

/** A small calendar store: saves create `tpl-new` or update in place; deletes remove. */
function mockCalendar(initial: SavedWorkoutTemplate[]): Ipc {
  const ipc: Ipc = { saved: [], entries: [] };
  let templates = [...initial];
  mockIPC((cmd, args) => {
    const payload = args as Record<string, unknown>;
    switch (cmd) {
      case 'list_imported_workouts':
        return [];
      case 'list_saved_routes':
        return [PARK];
      case 'get_training_calendar':
        return { version: 2, templates, entries: [] };
      case 'save_workout_template': {
        // The core's set/keep/clear rule for the default route.
        const input = payload.input as SaveWorkoutTemplateInput;
        ipc.saved.push(input);
        const id = input.id ?? 'tpl-new';
        const previous = templates.find((t) => t.id === id)?.routeId ?? null;
        const saved: SavedWorkoutTemplate = {
          ...TEMPLATE,
          ...input,
          id,
          routeId: input.clearRoute ? null : (input.routeId ?? previous),
        };
        templates = [...templates.filter((t) => t.id !== saved.id), saved];
        return saved;
      }
      case 'delete_workout_template':
        templates = templates.filter((t) => t.id !== payload.templateId);
        return null;
      case 'set_calendar_entry': {
        const input = payload.input as SetCalendarEntryInput;
        ipc.entries.push(input);
        return {
          id: `ent-${String(ipc.entries.length)}`,
          templateId: input.templateId,
          date: input.date,
        };
      }
      default:
        return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
    }
  });
  return ipc;
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label,
  );
}

function findButtons(label: string): HTMLButtonElement[] {
  return [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === label);
}

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('Nothing to click');
  act(() => {
    element.click();
  });
  await settle();
}

function routeTrigger(): HTMLElement | undefined {
  const label = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === 'Route (optional)',
  );
  const trigger = label === undefined ? null : document.getElementById(label.htmlFor);
  return trigger?.getAttribute('role') === 'combobox' ? trigger : undefined;
}

async function setScheduleDate(date: string): Promise<void> {
  const label = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === 'Schedule date',
  );
  const input = document.getElementById(label?.htmlFor ?? '') as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, date);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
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

test('a new workout saved twice updates the template it created; New workout starts another', async () => {
  const ipc = mockCalendar([]);
  await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  await click(findButton('Save template'));
  expect(document.body.textContent).toContain('Editing "Run Workout"');
  await click(findButton('Update template'));
  expect(ipc.saved.map((input) => input.id)).toEqual([null, 'tpl-new']);

  await click(findButton('New workout'));
  expect(document.body.textContent).not.toContain('Editing "Run Workout"');
  await click(findButton('Save template'));
  expect(ipc.saved.map((input) => input.id)).toEqual([null, 'tpl-new', null]);
});

test('Save and schedule twice adds the second date to the same new template', async () => {
  const ipc = mockCalendar([]);
  await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  await setScheduleDate('2026-12-14');
  await click(findButton('Save and schedule'));
  await setScheduleDate('2026-12-16');
  await click(findButton('Save and schedule'));

  expect(ipc.saved.map((input) => input.id)).toEqual([null, 'tpl-new']);
  expect(ipc.entries.map((entry) => [entry.templateId, entry.date])).toEqual([
    ['tpl-new', '2026-12-14'],
    ['tpl-new', '2026-12-16'],
  ]);
  expect(document.body.textContent).toContain('Updated "Run Workout" and scheduled for 2026-12-16');
});

test('deleting the edited template keeps its route shown, and the next save stores that route', async () => {
  const ipc = mockCalendar([TEMPLATE]);
  await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();
  await click(findButton('Load into builder'));
  expect(document.body.textContent).toContain('Editing "Z2 Walk"');
  expect(routeTrigger()?.textContent).toContain('Park Loop');

  await click(findButton('Delete'));
  await click(findButton('Delete workout'));
  expect(document.body.textContent).not.toContain('Editing "Z2 Walk"');
  expect(routeTrigger()?.textContent).toContain('Park Loop');

  await click(findButton('Save template'));
  expect(ipc.saved).toEqual([
    expect.objectContaining({ id: null, name: 'Z2 Walk', routeId: PARK.id, clearRoute: false }),
  ]);
});

test('deleting another saved workout leaves the edited template and its route alone', async () => {
  const other: SavedWorkoutTemplate = {
    ...TEMPLATE,
    id: 'tpl-other',
    name: 'Hill Walk',
    serialNumber: 8,
    updatedAt: TEMPLATE.updatedAt + 1,
    routeId: null,
  };
  const ipc = mockCalendar([TEMPLATE, other]);
  await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  // The list is newest first: "Hill Walk", then "Z2 Walk".
  await click(findButtons('Load into builder')[1]);
  expect(document.body.textContent).toContain('Editing "Z2 Walk"');
  await click(findButtons('Delete')[0]);
  await click(findButton('Delete workout'));

  expect(document.body.textContent).toContain('Editing "Z2 Walk"');
  await click(findButton('Update template'));
  expect(ipc.saved).toEqual([
    expect.objectContaining({ id: TEMPLATE.id, routeId: null, clearRoute: false }),
  ]);
});

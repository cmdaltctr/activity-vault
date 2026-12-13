// Workout default routes on the Workouts page (ADR-025): the builder's "Route (optional)" picker,
// saving the route choice, "New route..." hand-off and return, and "Send workout and route".
import { Decoder, Stream } from '@garmin/fitsdk';
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { WorkoutsPage } from './WorkoutsPage';

const UNIT = 3_900_000_001;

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
  watches: [{ unitId: UNIT, model: 'fenix 3 HR', autoBackup: false }],
};

const MOUNTED: WatchStatus = {
  unitId: UNIT,
  model: 'fenix 3 HR',
  ownerId: PROFILE.id,
  newFiles: 0,
  newMonitoringFiles: 0,
};

function summary(id: string, name: string): SavedRouteSummary {
  return {
    id,
    name,
    sport: 'walking',
    notes: '',
    source: 'manual',
    distanceM: 1400,
    ascentM: null,
    descentM: null,
    pointCount: 3,
    updatedAt: 1_797_000_000,
  };
}

const PARK = summary('route-park', 'Park Loop');
const HILL = summary('route-hill', 'Hill Reps');

const PARK_ROUTE: SavedRoute = {
  id: PARK.id,
  name: PARK.name,
  sport: PARK.sport,
  notes: '',
  source: 'manual',
  distanceM: PARK.distanceM,
  ascentM: null,
  descentM: null,
  updatedAt: PARK.updatedAt,
  waypoints: [],
  bounds: { minLat: 51.5, maxLat: 51.52, minLon: -0.12, maxLon: -0.1 },
  points: [
    { lat: 51.5, lon: -0.1, distanceM: 0, altitudeM: 10 },
    { lat: 51.51, lon: -0.11, distanceM: 700, altitudeM: null },
    { lat: 51.52, lon: -0.12, distanceM: 1400, altitudeM: 12 },
  ],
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
  sends: { cmd: string; args: Record<string, unknown> }[];
}

function mockWorkouts(templates: SavedWorkoutTemplate[] = [TEMPLATE]): Ipc {
  const ipc: Ipc = { saved: [], entries: [], sends: [] };
  let defaultRoute = templates[0]?.routeId ?? null;
  mockIPC((cmd, args) => {
    const payload = args as Record<string, unknown>;
    switch (cmd) {
      case 'list_imported_workouts':
        return [];
      case 'get_training_calendar':
        return { version: 2, templates, entries: [] };
      case 'list_saved_routes':
        return [PARK, HILL];
      case 'get_saved_route':
        return PARK_ROUTE;
      case 'save_workout_template': {
        // The core's set/keep/clear rule for the default route.
        const input = payload.input as SaveWorkoutTemplateInput;
        ipc.saved.push(input);
        if (input.clearRoute) defaultRoute = null;
        else if (input.routeId != null) defaultRoute = input.routeId;
        return { ...TEMPLATE, ...input, id: input.id ?? 'tpl-new', routeId: defaultRoute };
      }
      case 'set_calendar_entry': {
        const input = payload.input as SetCalendarEntryInput;
        ipc.entries.push(input);
        return { id: 'ent-1', templateId: input.templateId, date: input.date, routeId: HILL.id };
      }
      case 'send_workout_to_watch':
        ipc.sends.push({ cmd, args: payload });
        return { written: [{ originalName: 'Z2 Walk', watchName: 'A1B2C3D4.FIT', bytes: 1 }] };
      case 'send_workout_with_course_to_watch':
        ipc.sends.push({ cmd, args: payload });
        return {
          written: [
            { originalName: 'Z2 Walk', watchName: 'A1B2C3D4.FIT', bytes: 1 },
            { originalName: 'Park Loop', watchName: 'E5F6A7B8.FIT', bytes: 1 },
          ],
        };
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

async function chooseRoute(optionText: string): Promise<void> {
  await click(routeTrigger());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (el) => el.textContent.trim() === optionText,
  );
  await click(option);
}

function fileType(bytes: number[]): string | undefined {
  const decoder = new Decoder(Stream.fromByteArray(Uint8Array.from(bytes)));
  const { messages } = decoder.read() as { messages: { fileIdMesgs?: { type?: string }[] } };
  return messages.fileIdMesgs?.[0]?.type;
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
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

test('a loaded template shows its route and Update keeps, replaces or clears it', async () => {
  const ipc = mockWorkouts();
  await render(
    <WorkoutsPage profile={PROFILE} mountedWatches={[]} initialTemplateId={TEMPLATE.id} />,
  );
  await settle();

  expect(routeTrigger()?.textContent).toContain('Park Loop');
  await click(findButton('Update template'));
  expect(ipc.saved.at(-1)).toMatchObject({ id: TEMPLATE.id, routeId: null, clearRoute: false });

  await chooseRoute('Hill Reps');
  await click(findButton('Update template'));
  expect(ipc.saved.at(-1)).toMatchObject({ routeId: HILL.id, clearRoute: false });
  // The saved route is now the template's default, so a second Update changes nothing.
  expect(routeTrigger()?.textContent).toContain('Hill Reps');
  await click(findButton('Update template'));
  expect(ipc.saved.at(-1)).toMatchObject({ routeId: null, clearRoute: false });

  await chooseRoute('No route');
  await click(findButton('Update template'));
  expect(ipc.saved.at(-1)).toMatchObject({ routeId: null, clearRoute: true });
});

test('Save and schedule stores the default route and lets the new date copy it', async () => {
  const ipc = mockWorkouts([]);
  await render(<WorkoutsPage profile={PROFILE} mountedWatches={[]} />);
  await settle();

  await chooseRoute('Hill Reps');
  const dateLabel = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === 'Schedule date',
  );
  const dateInput = document.getElementById(dateLabel?.htmlFor ?? '') as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      dateInput,
      '2026-12-15',
    );
    dateInput.dispatchEvent(new Event('input', { bubbles: true }));
    dateInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await settle();
  await click(findButton('Save and schedule'));

  expect(ipc.saved).toEqual([
    expect.objectContaining({ id: null, routeId: HILL.id, clearRoute: false }),
  ]);
  expect(ipc.entries).toEqual([
    expect.objectContaining({ date: '2026-12-15', routeId: null, clearRoute: false }),
  ]);
});

test('"Send workout and route" writes the workout and a course in one batch', async () => {
  const ipc = mockWorkouts();
  await render(
    <WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} initialTemplateId={TEMPLATE.id} />,
  );
  await settle();

  expect(document.body.textContent).toContain('Linked route: Park Loop');
  await click(findButton('Send workout and route'));
  expect(ipc.sends.map((s) => s.cmd)).toEqual(['send_workout_with_course_to_watch']);
  const { unitId, workout, course } = ipc.sends[0]?.args as {
    unitId: number;
    workout: { name: string; bytes: number[] };
    course: { name: string; bytes: number[] };
  };
  expect(unitId).toBe(UNIT);
  expect(workout.name).toBe('Z2 Walk');
  expect(fileType(workout.bytes)).toBe('workout');
  expect(course.name).toBe('Park Loop');
  expect(fileType(course.bytes)).toBe('course');
  expect(document.body.textContent).toContain('Workout and course written to GARMIN/NEWFILES');

  await click(findButton('Send workout only'));
  expect(ipc.sends.map((s) => s.cmd)).toEqual([
    'send_workout_with_course_to_watch',
    'send_workout_to_watch',
  ]);
});

test('with no route the send button is unchanged and sends only the workout', async () => {
  const ipc = mockWorkouts([{ ...TEMPLATE, routeId: null }]);
  await render(
    <WorkoutsPage profile={PROFILE} mountedWatches={[MOUNTED]} initialTemplateId={TEMPLATE.id} />,
  );
  await settle();

  expect(findButton('Send workout and route')).toBeUndefined();
  expect(findButton('Send workout only')).toBeUndefined();
  await click(findButton('Send to watch'));
  expect(ipc.sends.map((s) => s.cmd)).toEqual(['send_workout_to_watch']);
});

test('"New route..." hands off the unsaved workout and the return restores it with the route', async () => {
  const ipc = mockWorkouts();
  const onNewRoute = vi.fn();
  const { unmount } = await render(
    <WorkoutsPage
      profile={PROFILE}
      mountedWatches={[]}
      initialTemplateId={TEMPLATE.id}
      onNewRoute={onNewRoute}
    />,
  );
  await settle();

  await click(findButton('New route...'));
  expect(onNewRoute).toHaveBeenCalledWith({
    templateId: TEMPLATE.id,
    draft: expect.objectContaining({ name: 'Z2 Walk', sport: 'walking' }) as unknown,
  });
  unmount();

  await render(
    <WorkoutsPage
      profile={PROFILE}
      mountedWatches={[]}
      initialTemplateId={TEMPLATE.id}
      resume={{ draft: { ...TEMPLATE, sport: 'walking', name: 'Z2 Walk Long' }, routeId: HILL.id }}
    />,
  );
  await settle();
  expect(routeTrigger()?.textContent).toContain('Hill Reps');
  await click(findButton('Update template'));
  expect(ipc.saved.at(-1)).toMatchObject({
    id: TEMPLATE.id,
    name: 'Z2 Walk Long',
    routeId: HILL.id,
    clearRoute: false,
  });
});

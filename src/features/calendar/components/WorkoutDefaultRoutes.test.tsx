// Workout default routes on the calendar (ADR-025): a new date shows the workout's default route
// and sends no route choice so the core copies it, the quick workout dialog saves a default route,
// and the drawer sends the workout with its entry's route as one batch.
import { Decoder, Stream } from '@garmin/fitsdk';
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import type { WorkoutHandoff } from '../../transfer/lib/handoff';
import { render, settle } from '../../../test/render';
import { CalendarRoutesContext } from '../hooks/calendar-routes';
import { QuickWorkoutDialog } from './QuickWorkoutDialog';
import { ScheduledWorkoutDrawer } from './ScheduledWorkoutDrawer';
import { ScheduleEntryDialog } from './ScheduleEntryDialog';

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
const RIVER = summary('route-river', 'River Run');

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

function withRoutes(onNewRoute?: (handoff: WorkoutHandoff) => void) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <CalendarRoutesContext.Provider
        value={{ routes: [PARK, RIVER], onOpenRoute: vi.fn(), onNewRoute }}
      >
        {children}
      </CalendarRoutesContext.Provider>
    );
  };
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

/** The Selector whose label reads `labelText`, found through the label's `for`. */
function selectorFor(labelText: string): HTMLElement | undefined {
  const label = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === labelText,
  );
  const trigger = label === undefined ? null : document.getElementById(label.htmlFor);
  return trigger?.getAttribute('role') === 'combobox' ? trigger : undefined;
}

async function chooseRoute(labelText: string, optionText: string): Promise<void> {
  await click(selectorFor(labelText));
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

type OnSave = Mock<(input: SetCalendarEntryInput) => Promise<void>>;

function saveSpy(): OnSave {
  return vi.fn<(input: SetCalendarEntryInput) => Promise<void>>().mockResolvedValue(undefined);
}

async function renderScheduleDialog(onSave: OnSave) {
  const Wrapper = withRoutes();
  await render(
    <Wrapper>
      <ScheduleEntryDialog
        templates={[TEMPLATE]}
        initialDate="2026-12-20"
        isSaving={false}
        error={null}
        onSave={onSave}
        onCreateTemplate={vi.fn()}
        onClose={vi.fn()}
      />
    </Wrapper>,
  );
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

test('a new date shows the default route and sends no choice, so the core copies it', async () => {
  const onSave = saveSpy();
  await renderScheduleDialog(onSave);

  expect(selectorFor('Route')?.textContent).toContain('Park Loop');
  await click(findButton('Schedule'));

  expect(onSave).toHaveBeenCalledWith({
    templateId: TEMPLATE.id,
    date: '2026-12-20',
    routeId: null,
    clearRoute: false,
  });
});

test('a new date can drop or replace the default route', async () => {
  const onSave = saveSpy();
  await renderScheduleDialog(onSave);

  await chooseRoute('Route', 'No route');
  await click(findButton('Schedule'));
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({ routeId: null, clearRoute: true }),
  );

  await chooseRoute('Route', 'River Run');
  await click(findButton('Schedule'));
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({ routeId: RIVER.id, clearRoute: false }),
  );
});

test('the quick workout dialog saves the chosen default route and hands off "New route..."', async () => {
  const onCreate = vi.fn().mockResolvedValue(null);
  const onNewRoute = vi.fn();
  const Wrapper = withRoutes(onNewRoute);
  await render(
    <Wrapper>
      <QuickWorkoutDialog
        isSaving={false}
        error={null}
        onCreate={onCreate}
        onCreated={vi.fn()}
        onBack={vi.fn()}
        onClose={vi.fn()}
      />
    </Wrapper>,
  );
  await settle();

  await chooseRoute('Route (optional)', 'River Run');
  await click(findButton('Next'));
  const sent = onCreate.mock.calls[0]?.[0] as SaveWorkoutTemplateInput;
  expect(sent).toMatchObject({ id: null, routeId: RIVER.id, clearRoute: false });

  await click(findButton('New route...'));
  expect(onNewRoute).toHaveBeenCalledWith({
    draft: expect.objectContaining({ name: sent.name, sport: sent.sport }) as unknown,
  });
});

test('the drawer sends the workout and the entry route as one batch', async () => {
  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === 'get_saved_route') return PARK_ROUTE;
    if (cmd === 'send_workout_with_course_to_watch') {
      return {
        written: [
          { originalName: 'Z2 Walk', watchName: 'A1B2C3D4.FIT', bytes: 1 },
          { originalName: 'Park Loop', watchName: 'E5F6A7B8.FIT', bytes: 1 },
        ],
      };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const Wrapper = withRoutes();
  await render(
    <Wrapper>
      <ScheduledWorkoutDrawer
        profile={PROFILE}
        mountedWatches={[MOUNTED]}
        item={{
          entry: { id: 'ent-1', templateId: TEMPLATE.id, date: '2026-12-15', routeId: PARK.id },
          template: TEMPLATE,
        }}
        templates={[TEMPLATE]}
        isSaving={false}
        error={null}
        onSaveSchedule={vi.fn()}
        onRemove={vi.fn()}
        onEditWorkout={vi.fn()}
        onClose={vi.fn()}
      />
    </Wrapper>,
  );
  await settle();

  await click(findButton('Send workout and route'));
  expect(calls.map((c) => c.cmd)).toEqual(['get_saved_route', 'send_workout_with_course_to_watch']);
  const { unitId, workout, course } = calls[1]?.args as {
    unitId: number;
    workout: { name: string; bytes: number[] };
    course: { name: string; bytes: number[] };
  };
  expect(unitId).toBe(UNIT);
  expect(fileType(workout.bytes)).toBe('workout');
  expect(course.name).toBe('Park Loop');
  expect(fileType(course.bytes)).toBe('course');
  expect(document.body.textContent).toContain('Workout and course written to GARMIN/NEWFILES');
});

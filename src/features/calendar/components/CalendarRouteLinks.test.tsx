// Route links on the calendar (spec training-calendar "Schedule workouts on calendar dates"):
// the chip with the route name, link and clear fields on save, and unknown route IDs.
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import { render, settle } from '../../../test/render';
import { CalendarRoutesContext } from '../hooks/calendar-routes';
import type { ScheduledCalendarItem } from '../lib/grid';
import { ScheduledWorkoutChip } from './ScheduledWorkoutChip';
import { ScheduledWorkoutDrawer } from './ScheduledWorkoutDrawer';
import { ScheduleEntryDialog } from './ScheduleEntryDialog';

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

const TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-walk',
  name: 'Z2 Chill Walk',
  sport: 'walking',
  notes: '',
  blocks: [
    {
      kind: 'step',
      stepType: 'warmup',
      notes: '',
      duration: { kind: 'time', seconds: 300 },
      target: { kind: 'open' },
    },
  ],
  serialNumber: 101,
  timeCreated: 1_100_000_000,
  updatedAt: 1_797_102_499,
};

function route(id: string, name: string): SavedRouteSummary {
  return {
    id,
    name,
    sport: 'walking',
    notes: '',
    source: 'manual',
    distanceM: 4000,
    ascentM: null,
    descentM: null,
    pointCount: 10,
    updatedAt: 1_797_000_000,
  };
}

const PARK = route('route-park', 'Park Loop 4k');
const RIVER = route('route-river', 'River Out-Back');

function item(routeId?: string | null): ScheduledCalendarItem {
  return {
    entry: {
      id: 'ent-1',
      templateId: TEMPLATE.id,
      date: '2026-12-15',
      ...(routeId === undefined ? {} : { routeId }),
    },
    template: TEMPLATE,
  };
}

function withRoutes(routes: SavedRouteSummary[], onOpenRoute = vi.fn()) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <CalendarRoutesContext.Provider value={{ routes, onOpenRoute }}>
        {children}
      </CalendarRoutesContext.Provider>
    );
  };
}

function findButton(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find(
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

/** Opens the Route selector in `document` and picks `optionText`. */
async function chooseRoute(optionText: string): Promise<void> {
  const label = [...document.querySelectorAll('label')].find((el) => el.textContent === 'Route');
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="combobox"]')].find((el) =>
    (el.getAttribute('aria-labelledby') ?? '').split(' ').includes(label?.id ?? 'none'),
  );
  await click(trigger);
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (el) => el.textContent.trim() === optionText,
  );
  await click(option);
}

function renderDrawer(
  entry: ScheduledCalendarItem,
  routes: SavedRouteSummary[],
  onSaveSchedule = vi.fn().mockResolvedValue(undefined),
  onOpenRoute = vi.fn(),
) {
  const Wrapper = withRoutes(routes, onOpenRoute);
  return render(
    <Wrapper>
      <ScheduledWorkoutDrawer
        profile={PROFILE}
        mountedWatches={[]}
        item={entry}
        templates={[TEMPLATE]}
        isSaving={false}
        error={null}
        onSaveSchedule={onSaveSchedule}
        onRemove={vi.fn()}
        onEditWorkout={vi.fn()}
        onClose={vi.fn()}
      />
    </Wrapper>,
  );
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value');
  act(() => {
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

async function moveDrawerEntryTo(date: string): Promise<void> {
  const dateLabel = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === 'Scheduled date',
  );
  const dateInput = document.getElementById(dateLabel?.getAttribute('for') ?? '');
  setInputValue(dateInput as HTMLInputElement, date);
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

test('a linked entry shows the route name on its card and opens the route on click', async () => {
  const onOpenRoute = vi.fn();
  const Wrapper = withRoutes([PARK], onOpenRoute);
  const { container } = await render(
    <Wrapper>
      <ScheduledWorkoutChip item={item(PARK.id)} density="detailed" onSelect={vi.fn()} />
    </Wrapper>,
  );
  await settle();

  await click(findButton(container, 'Route: Park Loop 4k'));
  expect(onOpenRoute).toHaveBeenCalledWith(PARK.id);
});

test('an unknown or missing route ID shows no chip and does not crash', async () => {
  const Wrapper = withRoutes([PARK]);
  const { container } = await render(
    <Wrapper>
      <ScheduledWorkoutChip item={item('route-deleted')} density="compact" onSelect={vi.fn()} />
      <ScheduledWorkoutChip item={item(null)} density="compact" onSelect={vi.fn()} />
      <ScheduledWorkoutChip item={item()} density="compact" onSelect={vi.fn()} />
    </Wrapper>,
  );
  await settle();

  expect(container.textContent).toContain('Z2 Chill Walk');
  expect(container.textContent).not.toContain('Route:');
});

test('moving a linked entry sends neither a route nor a clear, so the link stays', async () => {
  const onSaveSchedule = vi.fn().mockResolvedValue(undefined);
  await renderDrawer(item(PARK.id), [PARK, RIVER], onSaveSchedule);
  await settle();

  await moveDrawerEntryTo('2026-12-16');
  await click(findButton(document, 'Save schedule'));

  const sent = onSaveSchedule.mock.calls[0]?.[0] as SetCalendarEntryInput;
  expect(sent).toEqual({
    id: 'ent-1',
    templateId: 'tpl-walk',
    date: '2026-12-16',
    routeId: null,
    clearRoute: false,
  });
});

test('a move keeps the link while the route list is still empty', async () => {
  const onSaveSchedule = vi.fn().mockResolvedValue(undefined);
  await renderDrawer(item(PARK.id), [], onSaveSchedule);
  await settle();

  expect(document.body.textContent).not.toContain('Route:');
  await moveDrawerEntryTo('2026-12-17');
  await click(findButton(document, 'Save schedule'));

  expect(onSaveSchedule).toHaveBeenCalledWith(
    expect.objectContaining({ routeId: null, clearRoute: false }),
  );
});

test('linking a route sends its ID and enables Save without a date change', async () => {
  const onSaveSchedule = vi.fn().mockResolvedValue(undefined);
  await renderDrawer(item(null), [PARK, RIVER], onSaveSchedule);
  await settle();

  expect(findButton(document, 'Save schedule')?.getAttribute('aria-disabled')).toBe('true');
  await chooseRoute('River Out-Back');
  expect(findButton(document, 'Save schedule')?.getAttribute('aria-disabled')).not.toBe('true');
  await click(findButton(document, 'Save schedule'));

  expect(onSaveSchedule).toHaveBeenCalledWith({
    id: 'ent-1',
    templateId: 'tpl-walk',
    date: '2026-12-15',
    routeId: RIVER.id,
    clearRoute: false,
  });
});

test('choosing "No route" on a linked entry sends clearRoute without a route ID', async () => {
  const onSaveSchedule = vi.fn().mockResolvedValue(undefined);
  await renderDrawer(item(PARK.id), [PARK, RIVER], onSaveSchedule);
  await settle();

  await chooseRoute('No route');
  await click(findButton(document, 'Save schedule'));

  expect(onSaveSchedule).toHaveBeenCalledWith({
    id: 'ent-1',
    templateId: 'tpl-walk',
    date: '2026-12-15',
    routeId: null,
    clearRoute: true,
  });
});

test('the drawer chip opens the linked route', async () => {
  const onOpenRoute = vi.fn();
  await renderDrawer(item(PARK.id), [PARK], undefined, onOpenRoute);
  await settle();

  await click(findButton(document, 'Route: Park Loop 4k'));
  expect(onOpenRoute).toHaveBeenCalledWith(PARK.id);
});

test('scheduling a new entry can link a saved route', async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const Wrapper = withRoutes([PARK]);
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

  await chooseRoute('Park Loop 4k');
  await click(findButton(document, 'Schedule'));

  expect(onSave).toHaveBeenCalledWith({
    templateId: 'tpl-walk',
    date: '2026-12-20',
    routeId: PARK.id,
    clearRoute: false,
  });
});

test('rescheduling a linked entry from the dialog keeps the link', async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const Wrapper = withRoutes([PARK]);
  await render(
    <Wrapper>
      <ScheduleEntryDialog
        templates={[TEMPLATE]}
        initialDate="2026-12-15"
        editingItem={item(PARK.id)}
        isSaving={false}
        error={null}
        onSave={onSave}
        onCreateTemplate={vi.fn()}
        onClose={vi.fn()}
      />
    </Wrapper>,
  );
  await settle();

  await click(findButton(document, 'Save date'));

  expect(onSave).toHaveBeenCalledWith({
    id: 'ent-1',
    templateId: 'tpl-walk',
    date: '2026-12-15',
    routeId: null,
    clearRoute: false,
  });
});

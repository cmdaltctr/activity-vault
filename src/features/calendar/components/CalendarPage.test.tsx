import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { CalendarEntry } from '../../../ipc/bindings/CalendarEntry';
import type { CalendarYearDay } from '../../../ipc/bindings/CalendarYearDay';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import type { CalendarPosition } from '../hooks/use-calendar-position';
import { CalendarPage } from './CalendarPage';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Runner',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [{ unitId: 3_900_000_001, model: 'fenix 3 HR', autoBackup: false }],
};

const TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-1',
  name: '5x1km',
  sport: 'running',
  notes: '',
  blocks: [
    {
      kind: 'step',
      stepType: 'warmup',
      notes: '',
      duration: { kind: 'time', seconds: 600 },
      target: { kind: 'open' },
    },
  ],
  serialNumber: 12345,
  timeCreated: 1_165_000_000,
  updatedAt: 1_796_000_000,
};

const DEC_ACTIVITIES: CalendarActivityRow[] = [
  {
    id: 42,
    localDate: '2026-12-07',
    startTimeUtc: Date.UTC(2026, 11, 7, 7, 30) / 1000,
    utcOffsetS: 0,
    sport: 'running',
    subSport: null,
    distance: 10_000,
    movingTime: 3_000,
    elapsedTime: 3_060,
    calories: 620,
    multisport: null,
  },
  {
    id: 43,
    localDate: '2026-12-09',
    startTimeUtc: Date.UTC(2026, 11, 9, 17, 15) / 1000,
    utcOffsetS: 0,
    sport: 'cycling',
    subSport: null,
    distance: 25_000,
    movingTime: 3_600,
    elapsedTime: 3_700,
    calories: 780,
    multisport: null,
  },
];

const YEAR_DAYS_2026: CalendarYearDay[] = [
  { localDate: '2026-08-14', activityCount: 2, sports: ['running', 'cycling'] },
  { localDate: '2026-12-07', activityCount: 1, sports: ['running'] },
];

let store: TrainingCalendar;
let activitiesByRange: (startDate: string, endDate: string) => CalendarActivityRow[];
let ipcCalls: Array<[string, unknown]>;
let savedRoutes: SavedRouteSummary[];

/** The mocked IPC commands; each reads and updates the shared `store`. */
const HANDLERS: Record<string, (args: unknown) => unknown> = {
  get_training_calendar: () => {
    return {
      version: store.version,
      templates: [...store.templates],
      entries: [...store.entries],
    };
  },
  list_calendar_activities: (args) => {
    const { startDate, endDate } = args as { startDate: string; endDate: string };
    return activitiesByRange(startDate, endDate);
  },
  list_saved_routes: () => savedRoutes,
  get_calendar_year_days: () => {
    return YEAR_DAYS_2026;
  },
  save_workout_template: (args) => {
    const { input } = args as { input: SaveWorkoutTemplateInput };
    const id = input.id ?? `tpl-${String(store.templates.length + 1)}`;
    const template: SavedWorkoutTemplate = {
      id,
      name: input.name,
      sport: input.sport,
      notes: input.notes,
      blocks: input.blocks,
      serialNumber: 2000 + store.templates.length,
      timeCreated: 1_165_500_000,
      updatedAt: 1_796_600_000,
    };
    store = {
      ...store,
      templates: [...store.templates.filter((t) => t.id !== id), template],
    };
    return template;
  },
  set_calendar_entry: (args) => {
    const { input } = args as { input: SetCalendarEntryInput };
    const id = input.id ?? `ent-${String(store.entries.length + 1)}`;
    const entry: CalendarEntry = { id, templateId: input.templateId, date: input.date };
    store = {
      ...store,
      entries: [...store.entries.filter((e) => e.id !== id), entry],
    };
    return entry;
  },
  delete_calendar_entry: (args) => {
    const { entryId } = args as { entryId: string };
    store = { ...store, entries: store.entries.filter((e) => e.id !== entryId) };
    return null;
  },
  delete_workout_template: (args) => {
    const { templateId } = args as { templateId: string };
    store = {
      ...store,
      templates: store.templates.filter((t) => t.id !== templateId),
      entries: store.entries.filter((e) => e.templateId !== templateId),
    };
    return null;
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 9, 0)); // Mon 7 Dec 2026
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

  store = {
    version: 1,
    templates: [TEMPLATE],
    entries: [{ id: 'ent-1', templateId: TEMPLATE.id, date: '2026-12-07' }],
  };
  activitiesByRange = (startDate, endDate) =>
    DEC_ACTIVITIES.filter((row) => row.localDate >= startDate && row.localDate <= endDate);
  ipcCalls = [];
  savedRoutes = [];

  mockIPC((cmd, args) => {
    ipcCalls.push([cmd, args]);
    const handler = HANDLERS[cmd];
    if (handler !== undefined) return handler(args);
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function findControl(root: ParentNode, label: string): HTMLElement {
  const found = [
    ...root.querySelectorAll<HTMLElement>('button, [role="radio"], [role="button"]'),
  ].find((el) => el.getAttribute('aria-label') === label || el.textContent.trim() === label);
  if (found === undefined) throw new Error(`No control found for "${label}"`);
  return found;
}

async function clickEl(el: HTMLElement): Promise<void> {
  act(() => {
    el.click();
  });
  await settle();
}

// Holds the calendar position the way the profile frame does, and can hide the page (as
// opening an activity does) and show it again.
function CalendarHarness(props: {
  onOpenActivity: () => void;
  onOpenWorkouts: () => void;
  onOpenRoute: (routeId: string) => void;
}) {
  const [position, setPosition] = useState<CalendarPosition | null>(null);
  const [isShown, setIsShown] = useState(true);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIsShown((shown) => !shown);
        }}
      >
        Toggle page
      </button>
      {isShown && (
        <CalendarPage
          profile={PROFILE}
          mountedWatches={[]}
          position={position}
          onPositionChange={setPosition}
          onOpenActivity={props.onOpenActivity}
          onOpenWorkouts={props.onOpenWorkouts}
          onOpenRoute={props.onOpenRoute}
        />
      )}
    </>
  );
}

async function openCalendar(
  onOpenActivity = vi.fn(),
  onOpenWorkouts = vi.fn(),
  onOpenRoute = vi.fn(),
) {
  const rendered = await render(
    <CalendarHarness
      onOpenActivity={onOpenActivity}
      onOpenWorkouts={onOpenWorkouts}
      onOpenRoute={onOpenRoute}
    />,
  );
  await settle();
  return { ...rendered, onOpenActivity, onOpenWorkouts, onOpenRoute };
}

describe('Month view grid, chips, totals, and filters', () => {
  test('renders completed activity with sport accent and distinct scheduled workout on the same day, opening activity on click', async () => {
    const { container, onOpenActivity } = await openCalendar();

    expect(container.textContent).toContain('December 2026');
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
      expect(container.textContent).toContain(day);
    }

    const accent = container.querySelector('[data-sport-accent="running"]');
    expect(accent?.getAttribute('data-colour-var')).toBe('--color-data-categorical-orange');
    expect(container.textContent).toContain('10.0 km');
    expect(container.textContent).toContain('0:50');
    expect(container.textContent).toContain('620 kcal');

    expect(container.querySelector('[data-scheduled-glyph="true"]')).not.toBeNull();
    expect(container.textContent).toContain('5x1km');
    expect(container.textContent).toContain('Scheduled');

    const activityButton = container.querySelector<HTMLElement>(
      '[aria-label^="Running on 2026-12-07"]',
    );
    expect(activityButton).not.toBeNull();
    if (activityButton !== null) await clickEl(activityButton);
    expect(onOpenActivity).toHaveBeenCalledWith(42);
  });

  test('toggles the Weekly Totals column on and off from the Month footer switch', async () => {
    const { container } = await openCalendar();

    expect(container.textContent).toContain('35.0 km');
    const toggle = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.checked).toBe(true);

    if (toggle !== null) await clickEl(toggle);
    expect(toggle?.checked).toBe(false);
    // Weekly Totals column heading disappears (only the Switch label remains).
    const weeklyTotalsCount = (container.textContent.match(/Weekly Totals/g) ?? []).length;
    expect(weeklyTotalsCount).toBe(1);

    if (toggle !== null) await clickEl(toggle);
    expect(toggle?.checked).toBe(true);
    expect((container.textContent.match(/Weekly Totals/g) ?? []).length).toBeGreaterThan(1);
  });

  test('filters Month Totals by sport and updates Activities, Distance, Time, and Calories', async () => {
    const { container } = await openCalendar();

    expect(container.textContent).toContain('Month Totals');
    expect(container.textContent).toContain('35.0 km');
    expect(container.textContent).toContain('1,400 kcal');

    const selectorTrigger = container.querySelector<HTMLButtonElement>('button[role="combobox"]');
    expect(selectorTrigger).not.toBeNull();
    if (selectorTrigger !== null) await clickEl(selectorTrigger);

    const cyclingOption = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (opt) => opt.textContent.trim() === 'Cycling',
    );
    expect(cyclingOption).toBeDefined();
    if (cyclingOption !== undefined) await clickEl(cyclingOption);

    const monthTotalsCard = [...container.querySelectorAll<HTMLElement>('h2')]
      .find((h) => h.textContent === 'Month Totals')
      ?.closest('.astryx-card');
    expect(monthTotalsCard).not.toBeNull();
    const summaryText = monthTotalsCard?.textContent ?? '';
    expect(summaryText).toContain('Activities1');
    expect(summaryText).toContain('25.0 km');
    expect(summaryText).toContain('1:00');
    expect(summaryText).toContain('780 kcal');
    expect(summaryText).not.toContain('35.0 km');
  });

  test('shows a triathlon as one chip that opens the swim leg, and never offers Transition', async () => {
    // A synthetic triathlon on Mon 14 Dec 2026: swim, T1, bike, T2, run (first leg id 70).
    const legSports = ['open_water', 'transition', 'cycling', 'transition', 'running'];
    const race: CalendarActivityRow[] = legSports.map((sportKey, sessionIndex) => ({
      id: 70 + sessionIndex,
      localDate: '2026-12-14',
      startTimeUtc: Date.UTC(2026, 11, 14, 8) / 1000 + sessionIndex * 1200,
      utcOffsetS: 0,
      sport: sportKey,
      subSport: null,
      distance: 1000,
      movingTime: 1100,
      elapsedTime: 1200,
      calories: 620,
      multisport: { kind: 'triathlon', firstLegId: 70, legCount: 5, sessionIndex },
    }));
    activitiesByRange = () => race;
    const { container, onOpenActivity } = await openCalendar();

    const chips = [...container.querySelectorAll<HTMLElement>('[aria-label*=" on 2026-12-14, "]')];
    expect(chips.map((chip) => chip.getAttribute('aria-label'))).toEqual([
      'Triathlon on 2026-12-14, 5.0 km, 1:40, 3,100 kcal',
    ]);
    const [chip] = chips;
    if (chip !== undefined) await clickEl(chip);
    expect(onOpenActivity).toHaveBeenCalledWith(70);

    const selectorTrigger = container.querySelector<HTMLButtonElement>('button[role="combobox"]');
    if (selectorTrigger !== null) await clickEl(selectorTrigger);
    const options = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].map((opt) =>
      opt.textContent.trim(),
    );
    expect(options).toContain('Cycling');
    expect(options).not.toContain('Transition');
  });

  test('a triathlon from Sunday 23:30 into Monday is one chip in its own week, none in the next', async () => {
    // Swim on Sun 13 Dec 2026; T1, bike, T2 and run after midnight on Mon 14 Dec (first leg 80).
    const legSports = ['open_water', 'transition', 'cycling', 'transition', 'running'];
    const race: CalendarActivityRow[] = legSports.map((sportKey, sessionIndex) => ({
      id: 80 + sessionIndex,
      localDate: sessionIndex === 0 ? '2026-12-13' : '2026-12-14',
      startTimeUtc: Date.UTC(2026, 11, 13, 23, 30) / 1000 + sessionIndex * 1800,
      utcOffsetS: 0,
      sport: sportKey,
      subSport: null,
      distance: 1000,
      movingTime: 1700,
      elapsedTime: 1800,
      calories: 100,
      multisport: { kind: 'triathlon', firstLegId: 80, legCount: 5, sessionIndex },
    }));
    // The calendar command's rows: those dated in the range, plus every leg of a file that
    // has a leg in it (add-multisport-activities D9).
    activitiesByRange = (startDate, endDate) =>
      race.some((row) => row.localDate >= startDate && row.localDate <= endDate) ? race : [];
    const { container } = await openCalendar();
    await clickEl(findControl(container, 'Week'));

    const chipLabels = () =>
      [...container.querySelectorAll<HTMLElement>('[aria-label^="Triathlon on "]')].map((chip) =>
        chip.getAttribute('aria-label'),
      );
    expect(chipLabels()).toEqual(['Triathlon on 2026-12-13, 5.0 km, 2:30, 500 kcal']);
    expect(container.textContent).toContain('Activities1');

    await clickEl(findControl(container, 'Next period'));
    expect(container.textContent).toContain('14–20 Dec 2026');
    expect(chipLabels()).toEqual([]);
    // Bike and run count here; the swim is last week's and transitions never count.
    expect(container.textContent).toContain('Activities2');
  });
});

describe('Navigation and Week / Year views', () => {
  test('navigates periods with previous/next arrows and returns with Today', async () => {
    const { container } = await openCalendar();

    await clickEl(findControl(container, 'Previous period'));
    expect(container.textContent).toContain('November 2026');

    await clickEl(findControl(container, 'Today'));
    expect(container.textContent).toContain('December 2026');

    await clickEl(findControl(container, 'Next period'));
    expect(container.textContent).toContain('January 2027');
  });

  test('keeps the chosen month and view when the page is left and opened again', async () => {
    const { container } = await openCalendar();

    await clickEl(findControl(container, 'Year'));
    await clickEl(findControl(container, 'Previous period'));
    await clickEl(findControl(container, 'March'));
    expect(container.textContent).toContain('March 2025');

    await clickEl(findControl(container, 'Toggle page'));
    expect(container.textContent).not.toContain('March 2025');
    await clickEl(findControl(container, 'Toggle page'));
    await settle();
    expect(container.textContent).toContain('March 2025');

    await clickEl(findControl(container, 'Year'));
    await clickEl(findControl(container, 'Toggle page'));
    await clickEl(findControl(container, 'Toggle page'));
    await settle();
    for (const monthName of ['January', 'August', 'November']) {
      expect(container.textContent).toContain(monthName);
    }
    expect(container.textContent).not.toContain('March 2025');
  });

  test('switches to Week view with 7 columns and weekly totals matching activities', async () => {
    const { container } = await openCalendar();

    await clickEl(findControl(container, 'Week'));
    expect(container.textContent).toContain('7–13 Dec 2026');
    expect(container.textContent).toContain('Weekly Totals');
    expect(container.textContent).toContain('07:30');
    expect(container.textContent).toContain('35.0 km');
    expect(container.textContent).toContain('1,400 kcal');
    expect(container.textContent).toContain('5x1km');
  });

  test('renders 12 mini-months in Year view with indicators and jumps to Month view on day or month click', async () => {
    const { container } = await openCalendar();

    await clickEl(findControl(container, 'Year'));
    expect(container.textContent).toContain('2026');
    for (const monthName of ['January', 'March', 'August', 'December']) {
      expect(container.textContent).toContain(monthName);
    }
    expect(container.querySelector('[data-year-activity-bars="2"]')).not.toBeNull();
    expect(container.querySelector('[data-year-scheduled="true"]')).not.toBeNull();

    const aug14 = container.querySelector<HTMLElement>('[aria-label^="2026-08-14"]');
    expect(aug14).not.toBeNull();
    if (aug14 !== null) await clickEl(aug14);
    expect(container.textContent).toContain('August 2026');

    await clickEl(findControl(container, 'Year'));
    await clickEl(findControl(container, 'March'));
    expect(container.textContent).toContain('March 2026');
  });
});

describe('Local scheduling, rescheduling, and deletion', () => {
  test('schedules a workout onto a day, reschedules it, removes it, and deletes templates', async () => {
    const { container, onOpenWorkouts } = await openCalendar();

    // Schedule onto 2026-12-10 using the day cell quick action.
    await clickEl(findControl(container, 'Schedule workout on 2026-12-10'));
    const dialog = document.body.querySelector('dialog');
    expect(dialog).not.toBeNull();
    if (dialog !== null) {
      await clickEl(findControl(dialog, 'Schedule'));
    }
    expect(ipcCalls).toContainEqual([
      'set_calendar_entry',
      { input: { templateId: 'tpl-1', date: '2026-12-10', routeId: null, clearRoute: false } },
    ]);
    expect(container.textContent).toContain('2026-12-10');

    // Reschedule existing entry via its Reschedule button.
    await clickEl(findControl(container, 'Reschedule'));
    const editDialog = document.body.querySelector('dialog');
    expect(editDialog?.textContent).toContain('Reschedule workout');
    if (editDialog !== null) {
      await clickEl(findControl(editDialog, 'Save date'));
    }
    expect(
      ipcCalls.some(
        ([cmd, args]) =>
          cmd === 'set_calendar_entry' &&
          (args as { input: SetCalendarEntryInput }).input.id === 'ent-1',
      ),
    ).toBe(true);

    // Remove scheduled entry from the Upcoming list.
    await clickEl(findControl(container, 'Remove 5x1km on 2026-12-07'));
    expect(ipcCalls).toContainEqual(['delete_calendar_entry', { entryId: 'ent-1' }]);

    // Build new workout shortcut + template delete.
    await clickEl(findControl(container, 'Build new workout'));
    expect(onOpenWorkouts).toHaveBeenCalledOnce();

    await clickEl(findControl(container, 'Delete template 5x1km'));
    expect(ipcCalls).toContainEqual(['delete_workout_template', { templateId: 'tpl-1' }]);
  });

  test('opens right-hand workout drawer on chip click, edits date, removes entry, and jumps to Edit workout', async () => {
    store = {
      version: 2,
      templates: [TEMPLATE],
      entries: [{ id: 'ent-1', templateId: 'tpl-1', date: '2026-12-10' }],
    };
    const { container, onOpenWorkouts } = await openCalendar();

    // Clicking the scheduled workout chip opens the right-hand details drawer.
    await clickEl(findControl(container, 'View 5x1km (Running) on 2026-12-10'));
    expect(document.body.textContent).toContain('Running · Thu, 10 Dec 2026');
    expect(document.body.textContent).toContain('Warm up');
    expect(document.body.querySelector('[data-workout-overview]')).not.toBeNull();

    // Edit workout navigates straight to Workouts with the template ID.
    await clickEl(findControl(document.body, 'Edit workout'));
    expect(onOpenWorkouts).toHaveBeenCalledWith('tpl-1');

    // Re-open drawer and remove the scheduled entry in place.
    await clickEl(findControl(container, 'View 5x1km (Running) on 2026-12-10'));
    await clickEl(findControl(document.body, 'Remove from calendar'));
    expect(ipcCalls).toContainEqual(['delete_calendar_entry', { entryId: 'ent-1' }]);
  });

  test('shows the linked route name on the day card and the upcoming list and opens it on click', async () => {
    savedRoutes = [
      {
        id: 'route-park',
        name: 'Park Loop 4k',
        sport: 'walking',
        notes: '',
        source: 'manual',
        distanceM: 4000,
        ascentM: null,
        descentM: null,
        pointCount: 10,
        updatedAt: 1_797_000_000,
      },
    ];
    store = {
      version: 2,
      templates: [TEMPLATE],
      entries: [
        { id: 'ent-1', templateId: 'tpl-1', date: '2026-12-10', routeId: 'route-park' },
        { id: 'ent-2', templateId: 'tpl-1', date: '2026-12-11', routeId: 'route-gone' },
      ],
    };
    const { container, onOpenRoute } = await openCalendar();

    const chips = [...container.querySelectorAll('button')].filter(
      (b) => b.textContent === 'Route: Park Loop 4k',
    );
    expect(chips.length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).not.toContain('route-gone');

    const chip = chips[0];
    if (chip === undefined) throw new Error('route chip missing');
    await clickEl(chip);
    expect(onOpenRoute).toHaveBeenCalledWith('route-park');
  });

  test('creates a new workout inline from Schedule modal, clicks Next, and schedules it', async () => {
    const { container } = await openCalendar();

    await clickEl(findControl(container, 'Schedule workout on 2026-12-11'));
    let dialog = document.body.querySelector('dialog');
    expect(dialog).not.toBeNull();
    if (dialog !== null) {
      await clickEl(findControl(dialog, 'Create new workout'));
    }

    dialog = document.body.querySelector('dialog');
    expect(dialog?.textContent).toContain('Create new workout');
    if (dialog !== null) {
      await clickEl(findControl(dialog, 'Next'));
    }

    expect(ipcCalls.some(([cmd]) => cmd === 'save_workout_template')).toBe(true);
    dialog = document.body.querySelector('dialog');
    expect(dialog?.textContent).toContain('Schedule workout');
    if (dialog !== null) {
      await clickEl(findControl(dialog, 'Schedule'));
    }

    expect(ipcCalls).toContainEqual([
      'set_calendar_entry',
      { input: { templateId: 'tpl-2', date: '2026-12-11', routeId: null, clearRoute: false } },
    ]);
  });
});

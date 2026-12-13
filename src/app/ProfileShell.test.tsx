import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { WALK } from '../features/activity/lib/test-detail';
import { UpdatesProvider } from '../features/updates/components/UpdatesProvider';
import type { ActivityDetail } from '../ipc/bindings/ActivityDetail';
import type { Profile } from '../ipc/bindings/Profile';
import type { Series } from '../ipc/bindings/Series';
import { render, settle } from '../test/render';
import { ProfileShell } from './ProfileShell';
import { useAppState, type AppState } from './use-app-state';

// jsdom lacks matchMedia, which Astryx inputs read and uPlot reads when its module loads
// (other pages import it), so the stub is in place before the imports run.
const stubMatchMedia = vi.hoisted(() => {
  const stub = () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      media: query,
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  };
  stub();
  return stub;
});

// jsdom has no WebGL or canvas, so the chart mount is a plain marker (as in ActivityPage.test).
vi.mock('../features/activity/components/UPlotChart', () => ({
  UPlotChart: () => <output data-testid="chart" />,
}));

const ALEX: Profile = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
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

// A synthetic triathlon file: swim, transition, bike, transition, run (ids 11 to 15).
const LEGS = [
  { id: 11, sessionIndex: 0, sport: 'open_water' },
  { id: 12, sessionIndex: 1, sport: 'transition' },
  { id: 13, sessionIndex: 2, sport: 'cycling' },
  { id: 14, sessionIndex: 3, sport: 'transition' },
  { id: 15, sessionIndex: 4, sport: 'running' },
];

/** No samples and no positions: the page shows "No GPS data" and no map. */
const EMPTY_SERIES: Series = {
  sampleCount: 0,
  time: [],
  distance: [],
  altitude: [],
  heartRate: [],
  speed: [],
  cadence: [],
  temperature: [],
  lat: [],
  lon: [],
};

function legDetail(id: number): ActivityDetail {
  const leg = LEGS.find((candidate) => candidate.id === id);
  return {
    ...WALK,
    id,
    sport: leg?.sport ?? 'running',
    hasPositions: false,
    multisport: 'triathlon',
    legs: LEGS,
  };
}

/** Answers the commands the shell and its pages send; other reads get an empty list. */
function mockCommands() {
  mockIPC((cmd, args) => {
    if (cmd === 'open_profile') return ALEX;
    if (cmd === 'get_activity') return legDetail((args as { id: number }).id);
    if (cmd === 'get_activity_series') return EMPTY_SERIES;
    if (cmd === 'get_training_calendar') return { version: 1, templates: [], entries: [] };
    return [];
  });
}

beforeEach(stubMatchMedia);

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Renders the open profile's shell with the real app state, and returns that state. */
async function renderShell() {
  const latest: { state?: AppState } = {};
  function Root() {
    const app = useAppState();
    latest.state = app;
    return app.profile === null ? null : <ProfileShell app={app} profile={app.profile} />;
  }
  const { container } = await render(
    <UpdatesProvider>
      <Root />
    </UpdatesProvider>,
  );
  const state = () => {
    if (!latest.state) throw new Error('hook did not render');
    return latest.state;
  };
  act(() => {
    state().open(ALEX);
  });
  await settle();
  return { container, state };
}

function clickByText(root: HTMLElement, selector: string, text: string) {
  const found = [...root.querySelectorAll<HTMLElement>(selector)].find((el) =>
    el.textContent.includes(text),
  );
  if (found === undefined) throw new Error(`No ${selector} with "${text}"`);
  act(() => {
    found.click();
  });
}

test('a leg pill opens the other leg and Back still returns to the calendar', async () => {
  mockCommands();
  const { container, state } = await renderShell();
  // The swim leg, opened from its calendar chip.
  act(() => {
    state().navigate({ name: 'activity', id: 11, backTo: 'calendar' });
  });
  await settle();

  clickByText(container, '[role="tab"]', '5 Running');
  await settle();
  expect(state().view).toEqual({ name: 'activity', id: 15, backTo: 'calendar' });
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain(
    '5 Running',
  );

  clickByText(container, 'button', 'Back');
  await settle();
  expect(state().view).toEqual({ name: 'calendar' });
});

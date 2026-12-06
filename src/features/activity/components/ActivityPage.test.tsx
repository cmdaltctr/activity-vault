import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import type uPlot from 'uplot';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Series } from '../../../ipc/bindings/Series';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { ActivityPage } from './ActivityPage';

// jsdom has no WebGL or canvas, so the two thin mounts are replaced by markers that show
// what they were given. Everything around them (queries, rules, layout choices) is real.
vi.mock('./RouteMap', () => ({
  RouteMap: ({ coords }: { coords: unknown[] }) => (
    <output data-testid="map">{`route of ${String(coords.length)}`}</output>
  ),
}));
vi.mock('./UPlotChart', () => ({
  UPlotChart: ({ makeOptions }: { makeOptions: (width: number) => uPlot.Options }) => {
    const [x, y] = makeOptions(600).series;
    const label = (s: uPlot.Series | undefined) => (typeof s?.label === 'string' ? s.label : '');
    return <output data-testid="chart">{`${label(y)} by ${label(x)}`}</output>;
  },
}));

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

// Synthetic values only (AGENTS.md section 5).
const detail: ActivityDetail = {
  id: 7,
  sport: 'walking',
  subSport: null,
  startTimeUtc: 1_700_000_000,
  utcOffsetS: 0,
  offsetEstimated: false,
  distance: 3000,
  elapsedTime: 1800,
  movingTime: 1700,
  ascent: 10,
  descent: 10,
  avgHeartRate: 110,
  maxHeartRate: 130,
  calories: 150,
  avgSpeed: 1.7,
  maxSpeed: 2.2,
  poolLength: null,
  numLengths: null,
  deviceProduct: null,
  hasPositions: true,
  laps: [],
};

const series: Series = {
  sampleCount: 3,
  time: [0, 1, 2],
  distance: [0, 1, 2],
  altitude: [null, null, null],
  heartRate: [100, 101, 102],
  speed: [1, 1, 1],
  cadence: [null, null, null],
  temperature: [null, null, null],
  lat: [0.001, 0.002, 0.003],
  lon: [0.01, 0.02, 0.03],
};

function serve(reply: { detail?: ActivityDetail; series?: Series; fail?: string }) {
  const sent: [string, unknown][] = [];
  mockIPC((cmd, payload) => {
    sent.push([cmd, payload]);
    if (reply.fail === cmd) throwValue({ kind: 'not_found', message: 'That activity is gone.' });
    if (cmd === 'get_activity') return reply.detail ?? detail;
    if (cmd === 'get_activity_series') return reply.series ?? series;
    throw new Error(`unexpected command ${cmd}`);
  });
  return sent;
}

async function open(onBack: () => void = () => undefined) {
  const { container } = await render(
    <ActivityPage profileId="p1" activityId={7} onBack={onBack} />,
  );
  await settle();
  return container;
}

const charts = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-testid="chart"]')].map((e) => e.textContent);

test('asks for the summary and the samples with positions, thinned', async () => {
  const sent = serve({});
  await open();
  expect(sent).toContainEqual(['get_activity', { id: 7 }]);
  expect(sent).toContainEqual([
    'get_activity_series',
    { id: 7, options: { maxPoints: 2000, includePositions: true } },
  ]);
});

test('draws the route with every position (spec "Route shown")', async () => {
  serve({});
  const page = await open();
  expect(page.querySelector('[data-testid="map"]')?.textContent).toBe('route of 3');
  expect(page.textContent).not.toContain('No GPS data for this activity');
});

test('replaces the map with "No GPS data for this activity" (spec "No GPS")', async () => {
  const withoutPositions: Series = { ...series };
  delete withoutPositions.lat;
  delete withoutPositions.lon;
  serve({ detail: { ...detail, hasPositions: false }, series: withoutPositions });
  const page = await open();
  expect(page.textContent).toContain('No GPS data for this activity');
  expect(page.querySelector('[data-testid="map"]')).toBeNull();
});

test('shows one chart per data type, against distance by default (spec "Charts present")', async () => {
  serve({});
  const page = await open();
  expect(charts(page)).toEqual(['Heart rate by Distance', 'Pace by Distance']);
});

test('switching the axis to time redraws every chart against time (spec "Switch to time")', async () => {
  serve({});
  const page = await open();
  const time = [...page.querySelectorAll('[role="radio"]')].find((e) => e.textContent === 'Time');
  expect(time).toBeDefined();
  act(() => {
    (time as HTMLElement).click();
  });
  expect(charts(page)).toEqual(['Heart rate by Time', 'Pace by Time']);
});

test('without distance the charts use time and there is no axis switch (spec "Indoor activity")', async () => {
  serve({ series: { ...series, distance: [null, null, null], speed: [null, null, null] } });
  const page = await open();
  expect(charts(page)).toEqual(['Heart rate by Time']);
  expect(page.querySelector('[aria-label="Chart x-axis"]')).toBeNull();
});

test('hides the laps section when the activity has no laps (spec "Activity without laps")', async () => {
  serve({});
  const page = await open();
  expect(page.textContent).not.toContain('Laps');
});

test('shows the laps section when the activity has laps', async () => {
  const lap = {
    number: 1,
    startTimeUtc: 1_700_000_000,
    elapsedTime: 600,
    movingTime: 600,
    distance: 1000,
    avgSpeed: 1.7,
    maxSpeed: 2,
    avgHeartRate: 110,
    maxHeartRate: 120,
    ascent: 1,
    descent: 1,
    calories: 50,
  };
  serve({ detail: { ...detail, laps: [lap] } });
  const page = await open();
  expect(page.textContent).toContain('Laps');
});

test('shows the error message when the activity cannot be loaded', async () => {
  serve({ fail: 'get_activity' });
  const page = await open();
  expect(page.textContent).toContain('That activity is gone.');
});

test('the back button returns to the list', async () => {
  serve({});
  const onBack = vi.fn();
  const page = await open(onBack);
  const back = [...page.querySelectorAll('button')].find((b) => b.textContent === 'Back');
  act(() => {
    back?.click();
  });
  expect(onBack).toHaveBeenCalledOnce();
});

test('shows "Send course to watch" when GPS points exist and hides it without GPS (spec watch-transfer)', async () => {
  serve({});
  const withGps = await open();
  expect([...withGps.querySelectorAll('button')].map((b) => b.textContent)).toContain(
    'Send course to watch',
  );

  const withoutPositions: Series = { ...series };
  delete withoutPositions.lat;
  delete withoutPositions.lon;
  serve({ detail: { ...detail, hasPositions: false }, series: withoutPositions });
  const withoutGps = await open();
  expect([...withoutGps.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
    'Send course to watch',
  );
});

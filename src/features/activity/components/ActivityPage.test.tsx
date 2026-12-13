import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import type uPlot from 'uplot';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { MapPack } from '../../../ipc/bindings/MapPack';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { Series } from '../../../ipc/bindings/Series';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { resetMapDownloadStore } from '../../settings/lib/map-download-store';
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
  window.localStorage.clear();
  resetMapDownloadStore();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  window.localStorage.clear();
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
  timerTime: 1720,
  ascent: 10,
  descent: 10,
  minAltitude: 120,
  maxAltitude: 185,
  avgHeartRate: 110,
  maxHeartRate: 130,
  calories: 150,
  avgSpeed: 1.7,
  maxSpeed: 2.2,
  avgCadence: 92,
  maxCadence: 115,
  steps: 4200,
  avgPower: null,
  maxPower: null,
  aerobicTrainingEffect: 2.4,
  anaerobicTrainingEffect: 0.3,
  hrZones: {
    source: 'computed',
    maxHeartRate: 180,
    zones: [
      { zone: 1, minBpm: 90, maxBpm: 108, seconds: 600 },
      { zone: 2, minBpm: 109, maxBpm: 126, seconds: 900 },
      { zone: 3, minBpm: 127, maxBpm: 144, seconds: 180 },
      { zone: 4, minBpm: 145, maxBpm: 162, seconds: 20 },
      { zone: 5, minBpm: 163, maxBpm: null, seconds: 0 },
    ],
  },
  poolLength: null,
  numLengths: null,
  deviceProduct: null,
  hasPositions: true,
  laps: [],
  multisport: null,
  legs: [{ id: 7, sessionIndex: 0, sport: 'walking' }],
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

const SAVED_ROUTE: SavedRoute = {
  id: 'route-1',
  name: 'Walking route',
  sport: 'walking',
  notes: '',
  source: 'activity',
  distanceM: 3000,
  ascentM: null,
  descentM: null,
  bounds: { minLat: 0.001, maxLat: 0.003, minLon: 0.01, maxLon: 0.03 },
  waypoints: [],
  points: [],
  updatedAt: 1_797_000_000,
};

function serve(reply: {
  detail?: ActivityDetail;
  series?: Series;
  packs?: MapPack[];
  fail?: string;
}) {
  const sent: [string, unknown][] = [];
  let packs = reply.packs ?? [];
  mockIPC((cmd, payload) => {
    sent.push([cmd, payload]);
    if (reply.fail === cmd) throwValue({ kind: 'not_found', message: 'That activity is gone.' });
    if (cmd === 'get_activity') return reply.detail ?? detail;
    if (cmd === 'get_activity_series') return reply.series ?? series;
    if (cmd === 'list_map_packs') return packs;
    if (cmd === 'save_activity_as_route') {
      return { ...SAVED_ROUTE, name: (payload as { name: string }).name };
    }
    if (cmd === 'download_map_pack') {
      const arg = payload as { name: string; bbox: MapPack['bbox'] };
      const saved: MapPack = {
        id: '11111111-1111-4111-8111-111111111111',
        name: arg.name,
        region: null,
        country: null,
        bbox: arg.bbox,
        minZoom: 0,
        maxZoom: 14,
        tileCount: 120,
        sizeBytes: 3_000_000,
        createdAtUtc: 1_765_000_000,
        planetVersion: '20261122_124456_pt',
      };
      packs = [saved];
      return saved;
    }
    throw new Error(`unexpected command ${cmd}`);
  });
  return sent;
}

async function open(onBack: () => void = () => undefined, onOpenRoute?: (routeId: string) => void) {
  const { container } = await render(
    <ActivityPage
      profileId="p1"
      activityId={7}
      onBack={onBack}
      {...(onOpenRoute === undefined ? {} : { onOpenRoute })}
    />,
  );
  await settle();
  await settle();
  return container;
}

const charts = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-testid="chart"]')].map((e) => e.textContent);

function visibleText(node: Element): string {
  const clone = node.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return clone.textContent.trim();
}

function clickRoleOption(root: HTMLElement, role: string, label: string) {
  const el = [...root.querySelectorAll(`[role="${role}"]`)].find(
    (node) => visibleText(node) === label,
  );
  expect(el, `expected ${role} "${label}"`).toBeDefined();
  act(() => {
    (el as HTMLElement).click();
  });
}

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

test('replaces the map with "No GPS data for this activity" and hides layout toggle (spec "No GPS")', async () => {
  const withoutPositions: Series = { ...series };
  delete withoutPositions.lat;
  delete withoutPositions.lon;
  serve({ detail: { ...detail, hasPositions: false }, series: withoutPositions });
  const page = await open();
  expect(page.textContent).toContain('No GPS data for this activity');
  expect(page.querySelector('[data-testid="map"]')).toBeNull();
  expect(page.querySelector('[aria-label="Activity layout"]')).toBeNull();
  expect(page.querySelector('[data-testid="activity-side-by-side"]')).toBeNull();
});

test('toggles between Stacked and Side by side layout and persists preference', async () => {
  serve({});
  const page = await open();
  expect(page.querySelector('[data-testid="activity-side-by-side"]')).toBeNull();

  clickRoleOption(page, 'radio', 'Side by side');
  expect(page.querySelector('[data-testid="activity-side-by-side"]')).not.toBeNull();
  expect(window.localStorage.getItem('av.activityLayout')).toBe('side-by-side');

  clickRoleOption(page, 'radio', 'Stacked');
  expect(page.querySelector('[data-testid="activity-side-by-side"]')).toBeNull();
  expect(window.localStorage.getItem('av.activityLayout')).toBe('stacked');
});

test('shows Stats tab by default with HR unit switcher and Pace/Speed toggle', async () => {
  serve({});
  const page = await open();

  expect(page.textContent).toContain('2.4 Maintaining');
  expect(page.textContent).toContain('0.3 No Benefit');
  expect(page.textContent).toContain('4,200');
  expect(page.textContent).toContain('110 bpm');
  expect(page.textContent).toContain('Avg Pace');

  clickRoleOption(page, 'radio', '% of Max');
  expect(page.textContent).toContain('61%');
  expect(page.textContent).toContain('72%');

  clickRoleOption(page, 'radio', 'Zones');
  expect(page.textContent).toContain('Z2');
  expect(page.textContent).toContain('Z3');

  clickRoleOption(page, 'radio', 'Speed');
  expect(page.textContent).toContain('Avg Speed');
  expect(page.textContent).toContain('Max Speed');
});

test('switches to Time in Zones tab showing descending Zone 5 to Zone 1 and empty state', async () => {
  serve({});
  const page = await open();

  clickRoleOption(page, 'tab', 'Time in Zones');
  expect(page.textContent).toContain('Heart Rate Zones');
  expect(page.textContent).toContain('> 163 bpm · Maximum');
  expect(page.textContent).toContain('90 – 108 bpm · Warm Up');
  expect(page.textContent).toContain('Estimated from recorded heart rate using max HR 180 bpm');

  serve({ detail: { ...detail, hrZones: null } });
  const emptyPage = await open();
  clickRoleOption(emptyPage, 'tab', 'Time in Zones');
  expect(emptyPage.textContent).toContain('No heart rate zone data for this activity.');
});

test('switches to Laps tab showing empty state, or sortable laps with pinned Summary row', async () => {
  serve({});
  const emptyPage = await open();
  clickRoleOption(emptyPage, 'tab', 'Laps');
  expect(emptyPage.textContent).toContain('No laps recorded for this activity.');

  const laps = [1, 2].map((n) => ({
    number: n,
    startTimeUtc: 1_700_000_000 + n * 600,
    elapsedTime: 600,
    movingTime: 600,
    timerTime: 600,
    distance: 1000,
    avgSpeed: 1.7,
    maxSpeed: 2,
    avgGap: 1.75,
    avgHeartRate: 110 + n,
    maxHeartRate: 120 + n,
    ascent: 5,
    descent: 5,
    calories: 50,
    avgPower: 200,
    avgCadence: 92,
  }));
  serve({ detail: { ...detail, laps } });
  const page = await open();
  clickRoleOption(page, 'tab', 'Laps');

  const firstCells = () =>
    [...page.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')?.textContent.trim());
  expect(firstCells()).toEqual(['1', '2', 'Summary']);

  const sortBtn = page.querySelector('th button');
  expect(sortBtn).not.toBeNull();
  act(() => {
    (sortBtn as HTMLElement).click();
  });
  expect(firstCells()).toEqual(['2', '1', 'Summary']);
});

test('shows one chart per data type, against distance by default (spec "Charts present")', async () => {
  serve({});
  const page = await open();
  expect(charts(page)).toEqual(['Heart rate by Distance', 'Pace by Distance']);
});

test('switching the axis to time redraws every chart against time (spec "Switch to time")', async () => {
  serve({});
  const page = await open();
  clickRoleOption(page, 'radio', 'Time');
  expect(charts(page)).toEqual(['Heart rate by Time', 'Pace by Time']);
});

test('without distance the charts use time and there is no axis switch (spec "Indoor activity")', async () => {
  serve({ series: { ...series, distance: [null, null, null], speed: [null, null, null] } });
  const page = await open();
  expect(charts(page)).toEqual(['Heart rate by Time']);
  expect(page.querySelector('[aria-label="Chart x-axis"]')).toBeNull();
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

test('a triathlon leg shows "Triathlon" and leg pills; choosing one opens that leg (spec activity-detail)', async () => {
  serve({
    detail: {
      ...detail,
      sport: 'cycling',
      multisport: 'triathlon',
      legs: [
        { id: 5, sessionIndex: 0, sport: 'open_water' },
        { id: 6, sessionIndex: 1, sport: 'transition' },
        { id: 7, sessionIndex: 2, sport: 'cycling' },
        { id: 8, sessionIndex: 3, sport: 'transition' },
        { id: 9, sessionIndex: 4, sport: 'running' },
      ],
    },
  });
  const onOpenActivity = vi.fn();
  const { container: page } = await render(
    <ActivityPage
      profileId="p1"
      activityId={7}
      onBack={() => undefined}
      onOpenActivity={onOpenActivity}
    />,
  );
  await settle();
  await settle();
  const legs = page.querySelector('[role="tablist"][aria-label="Triathlon legs"]');
  expect(legs).not.toBeNull();
  expect(page.textContent).toContain('Triathlon');
  const pills = [...(legs?.querySelectorAll('[role="tab"]') ?? [])];
  expect(pills.map(visibleText)).toEqual([
    '1 Open water swimming',
    '2 Transition',
    '3 Cycling',
    '4 Transition',
    '5 Running',
  ]);
  const selected = pills.find((pill) => pill.getAttribute('aria-selected') === 'true');
  expect(selected === undefined ? '' : visibleText(selected)).toBe('3 Cycling');
  clickRoleOption(legs as HTMLElement, 'tab', '5 Running');
  expect(onOpenActivity).toHaveBeenCalledWith(9);
});

test('a single-session activity shows no leg pills (spec "Single-session activity")', async () => {
  serve({});
  const page = await open();
  expect(page.querySelector('[role="tablist"][aria-label$=" legs"]')).toBeNull();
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

test('offers "Download map for this area" only when uncovered and never calls remote search', async () => {
  const sent = serve({ packs: [] });
  const page = await open();
  const trigger = [...page.querySelectorAll('button')].find(
    (b) => b.textContent === 'Download map for this area',
  );
  expect(trigger).toBeDefined();

  act(() => {
    trigger?.click();
  });
  await settle();
  expect(document.body.textContent).toContain('Download map for this area');
  expect(document.body.textContent).toContain('never sent to any search service');

  const downloadBtn = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Download map',
  );
  act(() => {
    downloadBtn?.click();
  });
  await settle();

  expect(sent.some(([cmd]) => cmd === 'download_map_pack')).toBe(true);
  expect(sent.some(([cmd]) => cmd === 'search_map_places')).toBe(false);

  // When a saved pack already covers the route, the shortcut button is hidden.
  const coveringPack: MapPack = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Local area',
    region: null,
    country: null,
    bbox: { minLon: 0, minLat: 0, maxLon: 1, maxLat: 1 },
    minZoom: 0,
    maxZoom: 14,
    tileCount: 50,
    sizeBytes: 2_000_000,
    createdAtUtc: 1_765_000_000,
    planetVersion: '20261122_124456_pt',
  };
  serve({ packs: [coveringPack] });
  const coveredPage = await open();
  expect([...coveredPage.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
    'Download map for this area',
  );
});

test('offers "Save as route" only with GPS, saves under a watch-safe name and opens the route', async () => {
  const sent = serve({});
  const onOpenRoute = vi.fn();
  const page = await open(undefined, onOpenRoute);
  const trigger = [...page.querySelectorAll('button')].find(
    (b) => b.textContent === 'Save as route',
  );
  expect(trigger).toBeDefined();

  act(() => {
    trigger?.click();
  });
  await settle();
  const input = document.body.querySelector<HTMLInputElement>('dialog input');
  expect(input?.value).toBe('Walking route');

  const save = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Save route',
  );
  act(() => {
    save?.click();
  });
  await settle();

  expect(sent).toContainEqual(['save_activity_as_route', { activityId: 7, name: 'Walking route' }]);
  expect(document.body.textContent).toContain('Route saved as "Walking route"');

  const openRoute = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Open route',
  );
  act(() => {
    openRoute?.click();
  });
  expect(onOpenRoute).toHaveBeenCalledWith('route-1');
});

test('"Save as route" rejects a name that is not watch-safe and hides without GPS', async () => {
  const sent = serve({});
  const page = await open();
  const trigger = [...page.querySelectorAll('button')].find(
    (b) => b.textContent === 'Save as route',
  );
  act(() => {
    trigger?.click();
  });
  await settle();

  const input = document.body.querySelector<HTMLInputElement>('dialog input');
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    if (input !== null) {
      descriptor?.set?.call(input, 'Parc de la Citadelle, très long nom');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await settle();
  const save = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Save route',
  );
  expect(save?.getAttribute('aria-disabled')).toBe('true');
  expect(sent.some(([cmd]) => cmd === 'save_activity_as_route')).toBe(false);

  const withoutPositions: Series = { ...series };
  delete withoutPositions.lat;
  delete withoutPositions.lon;
  serve({ detail: { ...detail, hasPositions: false }, series: withoutPositions });
  const withoutGps = await open();
  expect([...withoutGps.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
    'Save as route',
  );
});

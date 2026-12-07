import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import type uPlot from 'uplot';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { MapPack } from '../../../ipc/bindings/MapPack';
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
  timerTime: null,
  ascent: 10,
  descent: 10,
  minAltitude: null,
  maxAltitude: null,
  avgHeartRate: 110,
  maxHeartRate: 130,
  calories: 150,
  avgSpeed: 1.7,
  maxSpeed: 2.2,
  avgCadence: null,
  maxCadence: null,
  steps: null,
  avgPower: null,
  maxPower: null,
  aerobicTrainingEffect: null,
  anaerobicTrainingEffect: null,
  hrZones: null,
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

async function open(onBack: () => void = () => undefined) {
  const { container } = await render(
    <ActivityPage profileId="p1" activityId={7} onBack={onBack} />,
  );
  await settle();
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
    timerTime: null,
    distance: 1000,
    avgSpeed: 1.7,
    maxSpeed: 2,
    avgGap: null,
    avgHeartRate: 110,
    maxHeartRate: 120,
    ascent: 1,
    descent: 1,
    calories: 50,
    avgPower: null,
    avgCadence: null,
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

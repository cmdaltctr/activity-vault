import { Decoder, Stream } from '@garmin/fitsdk';
import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { Series } from '../../../ipc/bindings/Series';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { SendCourseDialog } from './SendCourseDialog';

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

const DETAIL: ActivityDetail = {
  id: 7,
  sport: 'walking',
  subSport: null,
  startTimeUtc: 1_700_000_000,
  utcOffsetS: 0,
  offsetEstimated: false,
  distance: 1500,
  elapsedTime: 900,
  movingTime: 850,
  timerTime: null,
  ascent: 20,
  descent: 15,
  minAltitude: null,
  maxAltitude: null,
  avgHeartRate: 112,
  maxHeartRate: 132,
  calories: 120,
  avgSpeed: 1.7,
  maxSpeed: 2.1,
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
  multisport: null,
  legs: [{ id: 7, sessionIndex: 0, sport: 'walking' }],
};

const SERIES: Series = {
  sampleCount: 3,
  time: [0, 30, 60],
  distance: [0, 500, 1000],
  altitude: [50, 55, 60],
  heartRate: [100, 110, 120],
  speed: [1.5, 1.6, 1.7],
  cadence: [null, null, null],
  temperature: [null, null, null],
  lat: [55.94, 55.941, 55.942],
  lon: [-3.16, -3.161, -3.162],
};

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

test('disables sending with "Plug in your watch" when no watch is mounted and calls onClose on Cancel', async () => {
  const onClose = vi.fn();
  await render(
    <SendCourseDialog
      profile={PROFILE}
      mountedWatches={[]}
      detail={DETAIL}
      series={SERIES}
      onClose={onClose}
    />,
  );
  await settle();

  expect(document.body.textContent).toContain('Plug in your watch');
  const sendBtn = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Send course',
  );
  expect(sendBtn?.getAttribute('aria-disabled')).toBe('true');

  const cancelBtn = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Cancel',
  );
  expect(cancelBtn).toBeDefined();
  act(() => {
    cancelBtn?.click();
  });
  expect(onClose).toHaveBeenCalledOnce();
});

test('validates long or non-ASCII course names before encoding and sends valid course FIT', async () => {
  const sent: Array<{ cmd: string; args: { unitId: number; name: string; bytes: number[] } }> = [];
  mockIPC((cmd, args) => {
    if (cmd === 'send_course_to_watch') {
      sent.push({ cmd, args: args as { unitId: number; name: string; bytes: number[] } });
      return {
        written: [{ originalName: 'Walking route', watchName: 'WALKING_ROUTE.FIT', bytes: 200 }],
      };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  await render(
    <SendCourseDialog
      profile={PROFILE}
      mountedWatches={[MOUNTED]}
      detail={DETAIL}
      series={SERIES}
      onClose={vi.fn()}
    />,
  );
  await settle();

  const input = document.body.querySelector('dialog input') as HTMLInputElement;
  expect(input).not.toBeNull();
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    descriptor?.set?.call(input, 'Name Longer Than 15 Chars');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
  expect(document.body.textContent).toContain('15 characters');

  const sendBtn = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Send course',
  );
  expect(sendBtn?.getAttribute('aria-disabled')).toBe('true');

  act(() => {
    descriptor?.set?.call(input, 'Hill Loop');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
  expect(sendBtn?.getAttribute('aria-disabled')).not.toBe('true');

  act(() => {
    sendBtn?.click();
  });
  await settle();

  expect(sent).toHaveLength(1);
  expect(sent[0]?.args.name).toBe('Hill Loop');
  const bytes = Uint8Array.from(sent[0]?.args.bytes ?? []);
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  expect(decoder.checkIntegrity()).toBe(true);
  expect(document.body.textContent).toContain('Eject the watch cleanly from Finder');
});

function makeRoute(pointCount: number): SavedRoute {
  return {
    id: 'route-park',
    name: 'Park Loop 4k',
    sport: 'running',
    notes: '',
    source: 'manual',
    distanceM: pointCount - 1,
    ascentM: null,
    descentM: null,
    bounds: { minLat: 55.94, maxLat: 55.95, minLon: -3.17, maxLon: -3.16 },
    waypoints: [],
    points: Array.from({ length: pointCount }, (_, i) => ({
      lat: 55.94 + i * 0.00001,
      lon: -3.16 - i * 0.00001,
      distanceM: i,
      altitudeM: null,
    })),
    updatedAt: 1_797_000_000,
  };
}

test('sends a saved route as a course named after the route, thinned to 1,000 points', async () => {
  const sent: Array<{ unitId: number; name: string; bytes: number[] }> = [];
  mockIPC((cmd, args) => {
    if (cmd === 'send_course_to_watch') {
      sent.push(args as { unitId: number; name: string; bytes: number[] });
      return { written: [{ originalName: 'Park Loop 4k', watchName: 'PARKLOOP.FIT', bytes: 900 }] };
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  await render(
    <SendCourseDialog
      profile={PROFILE}
      mountedWatches={[MOUNTED]}
      route={makeRoute(1500)}
      onClose={vi.fn()}
    />,
  );
  await settle();

  const input = document.body.querySelector('dialog input') as HTMLInputElement;
  expect(input.value).toBe('Park Loop 4k');
  expect(document.body.textContent).toContain('1500 GPS points will be thinned evenly to 1000');

  const sendBtn = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Send course',
  );
  act(() => {
    sendBtn?.click();
  });
  await settle();

  expect(sent).toHaveLength(1);
  expect(sent[0]?.unitId).toBe(MOUNTED.unitId);
  expect(sent[0]?.name).toBe('Park Loop 4k');
  const decoder = new Decoder(Stream.fromByteArray(Uint8Array.from(sent[0]?.bytes ?? [])));
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read() as {
    messages: {
      courseMesgs?: Array<{ name?: string; sport?: string }>;
      recordMesgs?: unknown[];
    };
    errors: unknown[];
  };
  expect(errors).toEqual([]);
  expect(messages.courseMesgs?.[0]).toMatchObject({ name: 'Park Loop 4k', sport: 'running' });
  expect(messages.recordMesgs).toHaveLength(1000);
  expect(document.body.textContent).toContain('Eject the watch cleanly from Finder');
});

test('a saved route still needs a watch-safe name before it can be sent', async () => {
  mockIPC(() => throwValue({ kind: 'internal', message: 'no command expected' }));
  await render(
    <SendCourseDialog
      profile={PROFILE}
      mountedWatches={[MOUNTED]}
      route={makeRoute(20)}
      onClose={vi.fn()}
    />,
  );
  await settle();

  const input = document.body.querySelector('dialog input') as HTMLInputElement;
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    descriptor?.set?.call(input, 'Café run');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();

  expect(document.body.textContent).toContain('printable ASCII');
  const sendBtn = [...document.body.querySelectorAll<HTMLButtonElement>('dialog button')].find(
    (b) => b.textContent === 'Send course',
  );
  expect(sendBtn?.getAttribute('aria-disabled')).toBe('true');
});

import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { SleepSummary } from '../../../ipc/bindings/SleepSummary';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { SleepPage } from './SleepPage';

type Hover = (u: { cursor: { idx: number | null } }) => void;

// uPlot needs a canvas; record what the page asks it to draw instead.
const plots = vi.hoisted(() => [] as { labels: string[]; data: unknown[]; hover?: Hover }[]);
vi.mock('uplot', () => {
  function FakePlot(
    opts: { series: { label?: string }[]; hooks: { setCursor: Hover[] } },
    data: unknown[],
  ) {
    plots.push({
      labels: opts.series.slice(1).map((s) => s.label ?? ''),
      data,
      ...(opts.hooks.setCursor[0] === undefined ? {} : { hover: opts.hooks.setCursor[0] }),
    });
    return { width: 0, setSize: () => undefined, destroy: () => undefined };
  }
  FakePlot.paths = {};
  return { default: FakePlot };
});

interface Sent {
  range: HealthRange;
  endDate: string;
  startDate?: string;
}
let sent: Sent[] = [];
let reply: (args: Sent) => SleepSummary;

const NIGHT = { nights: 1, deepS: 3600, lightS: 14400, remS: null, awakeS: 1800 };

function withNights(args: Sent): SleepSummary {
  return {
    granularity: args.range === 'year1' ? 'weekly' : 'daily',
    startDate: args.range === 'day1' ? args.endDate : '2024-02-26',
    endDate: args.endDate,
    nights: 1,
    avgTotalS: 18000,
    avgDeepS: 3600,
    avgLightS: 14400,
    avgRemS: null,
    avgAwakeS: 1800,
    night:
      args.range === 'day1'
        ? { sleepStartUtc: null, sleepEndUtc: null, confirmation: null, retro: false }
        : null,
    points: [{ label: '26 Feb', date: '2024-02-26', ...NIGHT }],
    availableYears: [2024, 2023],
  };
}

function noNights(args: Sent): SleepSummary {
  return {
    ...withNights(args),
    nights: 0,
    avgTotalS: null,
    avgDeepS: null,
    avgLightS: null,
    avgAwakeS: null,
    night: null,
    points: [],
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2024, 2, 3, 9, 0));
  plots.length = 0;
  sent = [];
  reply = withNights;
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  );
  mockIPC((cmd, args) => {
    if (cmd !== 'get_sleep_summary') throw new Error(`unexpected ${cmd}`);
    const request = args as unknown as Sent;
    sent.push(request);
    return reply(request);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(container: HTMLElement, name: string): HTMLElement {
  const all = [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')];
  const found = all.find((el) => (el.getAttribute('aria-label') ?? el.textContent.trim()) === name);
  if (found === undefined) throw new Error(`no control "${name}"`);
  return found;
}

async function press(container: HTMLElement, name: string) {
  act(() => {
    button(container, name).click();
  });
  await settle();
}

async function open() {
  const { container } = await render(<SleepPage profileId="p1" />);
  await settle();
  return container;
}

describe('SleepPage', () => {
  test('opens on 1 Year with stacked stages, tiles and a dash for missing REM', async () => {
    const page = await open();
    expect(sent).toEqual([{ range: 'year1', endDate: '2024-03-03' }]);
    expect(page.textContent).toContain('Weekly Averages');
    expect(page.textContent).toContain('26 Feb 2024 – 3 Mar 2024');
    expect(plots.at(-1)?.labels).toEqual(['Awake', 'Light', 'Deep']);
    expect(plots.at(-1)?.data).toEqual([[0], [5.5], [5], [1]]);
    expect(page.textContent).toContain('Avg Sleep5:00');
    expect(page.textContent).toContain('REM–');
    expect(page.textContent).not.toContain('Bedtime');
  });

  test('shows the hovered bucket stage times', async () => {
    const page = await open();
    act(() => {
      plots.at(-1)?.hover?.({ cursor: { idx: 0 } });
    });
    expect(page.textContent).toContain('Week of 26 Feb 2024');
    expect(page.textContent).toContain('Light 4:00');
  });

  test('1 Day shows the night card and stepping moves by a day', async () => {
    const page = await open();
    await press(page, '1 Day');
    expect(sent.at(-1)).toEqual({ range: 'day1', endDate: '2024-03-03' });
    expect(page.textContent).toContain('Nightly Sleep');
    expect(page.textContent).toContain('Bedtime–');
    expect(page.textContent).toContain('Time in Bed–');
    await press(page, 'Previous day');
    expect(sent.at(-1)).toEqual({ range: 'day1', endDate: '2024-03-02' });
    await press(page, 'Today');
    expect(sent.at(-1)?.endDate).toBe('2024-03-03');
  });

  test('1 Day shows the night confirmation as a badge', async () => {
    reply = (args) => ({
      ...withNights(args),
      night: {
        sleepStartUtc: null,
        sleepEndUtc: null,
        confirmation: 'ENHANCED_CONFIRMED_FINAL',
        retro: false,
      },
    });
    const page = await open();
    await press(page, '1 Day');
    expect(page.textContent).toContain('Enhanced confirmed final');
  });

  test('a range with no nights shows the empty state and no chart', async () => {
    reply = noNights;
    const page = await open();
    expect(page.textContent).toContain('No sleep data in this period');
    expect(plots).toHaveLength(0);
    expect(page.textContent).not.toContain('Avg Sleep');
  });

  test('picking a year asks for that whole year, like Heart Rate and Steps', async () => {
    const container = await open();
    const trigger = [...container.querySelectorAll<HTMLElement>('[role="combobox"]')].find((el) =>
      el.textContent.includes('All years'),
    );
    if (trigger === undefined) throw new Error('no Year picker');
    act(() => {
      trigger.click();
    });
    await settle();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (el) => el.textContent.trim() === '2023',
    );
    if (option === undefined) throw new Error('no 2023 option');
    act(() => {
      option.click();
    });
    await settle();
    expect(sent.at(-1)).toEqual({
      range: 'custom',
      startDate: '2023-01-01',
      endDate: '2023-12-31',
    });
    expect(container.textContent).toContain('Start date');
  });

  test('an IPC error shows its message', async () => {
    mockIPC(() => throwValue({ kind: 'invalid_input', message: 'Open a profile first.' }));
    const page = await open();
    expect(page.textContent).toContain('Open a profile first.');
  });
});

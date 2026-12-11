import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { HydrationSummary } from '../../../ipc/bindings/HydrationSummary';
import { render, settle } from '../../../test/render';
import { HydrationCard } from './HydrationCard';

// jsdom has no canvas, so uPlot is replaced by a stand-in that records each chart.
interface ChartRecord {
  series: { label?: string; stroke?: unknown }[];
  data: unknown[];
  destroyed: boolean;
}
const charts = vi.hoisted(() => ({ created: [] as ChartRecord[] }));
vi.mock('uplot', () => ({
  default: class {
    record: ChartRecord;
    width = 0;
    constructor(opts: { series: ChartRecord['series'] }, data: unknown[]) {
      this.record = { series: opts.series, data, destroyed: false };
      charts.created.push(this.record);
    }
    setSize() {
      // The stand-in has nothing to resize.
    }
    destroy() {
      this.record.destroyed = true;
    }
  },
}));

const COLOURS = {
  light: { '--color-data-categorical-blue': 'rgb(1, 113, 227)' },
  dark: { '--color-data-categorical-blue': 'rgb(60, 150, 255)' },
} as Record<'light' | 'dark', Record<string, string>>;

let dark = false;
const appearanceListeners = new Set<() => void>();
let sent: [string, unknown][] = [];
let reply: HydrationSummary;
const realComputedStyle = window.getComputedStyle.bind(window);

function summary(overrides: Partial<HydrationSummary> = {}): HydrationSummary {
  return {
    hasData: true,
    granularity: 'daily',
    startDate: '2026-11-09',
    endDate: '2026-12-06',
    days: 2,
    avgIntakeMl: 2350,
    avgEstimatedSweatLossMl: 640,
    avgMeasuredSweatLossMl: null,
    points: [
      {
        label: '5 Dec',
        date: '2026-12-05',
        days: 1,
        intakeMl: 2000,
        estimatedSweatLossMl: 500,
        measuredSweatLossMl: null,
      },
      {
        label: '6 Dec',
        date: '2026-12-06',
        days: 1,
        intakeMl: 2700,
        estimatedSweatLossMl: 780,
        measuredSweatLossMl: null,
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0)); // 6 December 2026, local
  dark = false;
  appearanceListeners.clear();
  charts.created = [];
  sent = [];
  reply = summary();
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return dark;
    },
    addEventListener: (_type: string, listener: () => void) => appearanceListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      appearanceListeners.delete(listener),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        // jsdom has no layout, so nothing ever resizes.
      }
      unobserve() {
        // Nothing to stop.
      }
      disconnect() {
        // Nothing to stop.
      }
    },
  );
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const name = /^var\((--[a-z0-9-]+)\)$/.exec((element as HTMLElement).style.color)?.[1];
    if (name === undefined) return realComputedStyle(element, pseudo);
    return { color: COLOURS[dark ? 'dark' : 'light'][name] ?? '' } as CSSStyleDeclaration;
  });
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'get_hydration_summary') return reply;
    throw new Error(`unexpected command ${cmd}`);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  const rendered = await render(<HydrationCard profileId="p1" />);
  await settle();
  return rendered;
}

describe('HydrationCard (spec "Hydration on Overview")', () => {
  test('asks for the last 4 weeks ending today', async () => {
    await open();
    expect(sent).toEqual([['get_hydration_summary', { range: 'weeks4', endDate: '2026-12-06' }]]);
  });

  test('switches between 7 Days, 4 Weeks, 1 Year and All, and names the period', async () => {
    const { container } = await open();
    const press = async (name: string) => {
      const item = [...container.querySelectorAll<HTMLElement>('[role="radio"], button')].find(
        (el) => (el.getAttribute('aria-label') ?? el.textContent.trim()) === name,
      );
      if (item === undefined) throw new Error(`no control "${name}"`);
      act(() => {
        item.click();
      });
      await settle();
    };
    await press('1 Year');
    expect(sent.at(-1)).toEqual([
      'get_hydration_summary',
      { range: 'year1', endDate: '2026-12-06' },
    ]);
    expect(container.textContent).toContain('Last year');
    await press('All');
    expect(sent.at(-1)).toEqual(['get_hydration_summary', { range: 'all', endDate: '2026-12-06' }]);
    expect(container.textContent).toContain('All time');
    await press('7 Days');
    expect(sent.at(-1)).toEqual([
      'get_hydration_summary',
      { range: 'days7', endDate: '2026-12-06' },
    ]);
    expect(container.textContent).toContain('Last 7 days');
  });

  test('names the chosen period when it has no entries', async () => {
    reply = summary({ days: 0, avgIntakeMl: null, avgEstimatedSweatLossMl: null, points: [] });
    const { container } = await open();
    const year = [...container.querySelectorAll<HTMLElement>('[role="radio"], button')].find(
      (el) => el.textContent.trim() === '1 Year',
    );
    act(() => {
      year?.click();
    });
    await settle();
    expect(container.textContent).toContain('No hydration logged in the last year.');
  });

  test('renders nothing when the profile has no hydration data', async () => {
    reply = summary({ hasData: false, days: 0, avgIntakeMl: null, points: [] });
    const { container } = await open();
    expect(container.textContent).toBe('');
    expect(charts.created).toHaveLength(0);
  });

  test('shows the averages, the logged days and one chart', async () => {
    const { container } = await open();
    const text = container.textContent;
    expect(text).toContain('Hydration');
    expect(text).toContain('Last 4 weeks');
    expect(text).toContain('2,350 ml');
    expect(text).toContain('640 ml');
    expect(text).toContain('Days logged');
    expect(text).toContain('–');
    expect(charts.created).toHaveLength(1);
    const chart = charts.created[0];
    expect(chart?.series.map((s) => s.label)).toEqual(['Date', 'Intake', 'Estimated sweat loss']);
    expect(chart?.series[1]?.stroke).toBe('rgb(1, 113, 227)');
    expect(chart?.data[1]).toEqual([2000, 2700]);
  });

  test('says so when there is hydration data but none in the last 4 weeks', async () => {
    reply = summary({
      days: 0,
      avgIntakeMl: null,
      avgEstimatedSweatLossMl: null,
      points: [],
    });
    const { container } = await open();
    expect(container.textContent).toContain('No hydration logged in the last 4 weeks.');
    expect(charts.created).toHaveLength(0);
  });

  test('redraws in the new colours when macOS switches to dark mode', async () => {
    await open();
    dark = true;
    for (const listener of appearanceListeners) listener();
    await settle();
    expect(charts.created).toHaveLength(2);
    expect(charts.created[0]?.destroyed).toBe(true);
    expect(charts.created[1]?.series[1]?.stroke).toBe('rgb(60, 150, 255)');
  });
});

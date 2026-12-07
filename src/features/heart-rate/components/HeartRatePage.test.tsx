import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { HeartRateSummary } from '../../../ipc/bindings/HeartRateSummary';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { HeartRatePage } from './HeartRatePage';

interface ChartRecord {
  series: { label?: string; stroke?: unknown }[];
  data: unknown[];
  setCursor?: (u: { cursor: { idx: number | null } }) => void;
  destroyed: boolean;
}

const charts = vi.hoisted(() => ({ created: [] as ChartRecord[] }));
vi.mock('uplot', () => ({
  default: class {
    width = 640;
    height = 260;
    record: ChartRecord;
    constructor(
      opts: {
        series: ChartRecord['series'];
        hooks?: { setCursor?: ((u: { cursor: { idx: number | null } }) => void)[] };
      },
      data: unknown[],
    ) {
      const setCursor = opts.hooks?.setCursor?.[0];
      this.record = {
        series: opts.series,
        data,
        ...(setCursor === undefined ? {} : { setCursor }),
        destroyed: false,
      };
      charts.created.push(this.record);
    }
    setSize() {
      // jsdom has no layout canvas.
    }
    destroy() {
      this.record.destroyed = true;
    }
  },
}));

const COLOURS = {
  light: {
    '--color-data-categorical-blue': 'rgb(1, 113, 227)',
    '--color-data-categorical-red': 'rgb(215, 45, 55)',
    '--color-text-secondary': 'rgb(100, 100, 100)',
    '--color-border': 'rgb(220, 220, 220)',
  },
  dark: {
    '--color-data-categorical-blue': 'rgb(60, 150, 255)',
    '--color-data-categorical-red': 'rgb(255, 105, 97)',
    '--color-text-secondary': 'rgb(180, 180, 180)',
    '--color-border': 'rgb(60, 60, 60)',
  },
} as Record<'light' | 'dark', Record<string, string>>;

let dark = false;
const appearanceListeners = new Set<() => void>();
let sent: { range: HealthRange; endDate: string; startDate?: string }[] = [];
let reply: (args: { range: HealthRange; endDate: string; startDate?: string }) => HeartRateSummary;

const realComputedStyle = window.getComputedStyle.bind(window);

function sampleSummary(range: HealthRange, endDate: string, startDate?: string): HeartRateSummary {
  if (range === 'day1') {
    return {
      source: 'monitoring',
      granularity: 'intraday',
      startDate: endDate,
      endDate,
      availableYears: [2026, 2025],
      avgResting: 58,
      avgHigh: 138,
      points: [
        { label: '06:00', date: endDate, minuteOfDay: 360, resting: null, high: null, value: 58 },
        { label: '14:30', date: endDate, minuteOfDay: 870, resting: null, high: null, value: 138 },
      ],
    };
  }
  const resolvedStart =
    startDate ??
    (range === 'days7'
      ? '2026-11-30'
      : range === 'weeks4'
        ? '2026-11-09'
        : range === 'all'
          ? '2024-01-01'
          : '2025-12-08');
  return {
    source: 'monitoring',
    granularity:
      range === 'all' ? 'monthly' : range === 'year1' || range === 'custom' ? 'weekly' : 'daily',
    startDate: resolvedStart,
    endDate,
    availableYears: [2026, 2025, 2024],
    avgResting: 60,
    avgHigh: 125,
    points: [
      {
        label: range === 'all' ? 'Jan 2024' : '8 Dec',
        date: resolvedStart,
        minuteOfDay: null,
        resting: 59,
        high: 120,
        value: null,
      },
      {
        label: range === 'all' ? 'Dec 2026' : '6 Dec',
        date: endDate,
        minuteOfDay: null,
        resting: 61,
        high: 130,
        value: null,
      },
    ],
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0));
  dark = false;
  appearanceListeners.clear();
  charts.created = [];
  sent = [];
  reply = ({ range, endDate }) => sampleSummary(range, endDate);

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
        // No layout in jsdom.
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
    if (cmd === 'get_heart_rate_summary') {
      const payload = args as { range: HealthRange; endDate: string };
      sent.push(payload);
      return reply(payload);
    }
    throw new Error(`unexpected command ${cmd}`);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function control(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')].find(
    (el) => el.getAttribute('aria-label') === label || el.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`no control "${label}"`);
  return found;
}

function hasControl(container: HTMLElement, label: string): boolean {
  return [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')].some(
    (el) => el.getAttribute('aria-label') === label || el.textContent.trim() === label,
  );
}

async function click(element: HTMLElement): Promise<void> {
  act(() => {
    element.click();
  });
  await settle();
}

async function openPage() {
  const rendered = await render(<HeartRatePage profileId="p1" />);
  await settle();
  return rendered;
}

describe('HeartRatePage default view and KPI metrics', () => {
  test('opens on 1 Year ending today with Weekly Averages, Resting/High chart and KPIs', async () => {
    const { container } = await openPage();
    expect(sent).toEqual([{ range: 'year1', endDate: '2026-12-06' }]);
    expect(container.textContent).toContain('Heart Rate');
    expect(container.textContent).toContain('8 Dec 2025 – 6 Dec 2026');
    expect(container.textContent).toContain('Weekly Averages');
    expect(container.textContent).toContain('Avg Resting');
    expect(container.textContent).toContain('60 bpm');
    expect(container.textContent).toContain('Avg High');
    expect(container.textContent).toContain('125 bpm');
    expect(container.textContent).toContain('Resting');
    expect(container.textContent).toContain('High');
    expect(control(container, 'Next year').getAttribute('aria-disabled')).toBe('true');
    expect(hasControl(container, 'Today')).toBe(false);

    expect(charts.created).toHaveLength(1);
    expect(charts.created[0]?.series.map((s) => s.label)).toEqual(['Week', 'Resting', 'High']);
    expect(charts.created[0]?.series[1]?.stroke).toBe('rgb(1, 113, 227)');
    expect(charts.created[0]?.series[2]?.stroke).toBe('rgb(215, 45, 55)');
  });

  test('updates hover readout when uPlot reports a hovered point', async () => {
    const { container } = await openPage();
    act(() => {
      charts.created[0]?.setCursor?.({ cursor: { idx: 0 } });
    });
    expect(container.textContent).toContain('Week of 8 Dec 2025');
    expect(container.textContent).toContain('Resting 59 bpm');
    expect(container.textContent).toContain('High 120 bpm');
  });
});

describe('range switching and date stepping', () => {
  test('switches between 1 Day, 7 Days, 4 Weeks and 1 Year with matching subtitles', async () => {
    const { container } = await openPage();

    await click(control(container, '1 Day'));
    expect(sent.at(-1)).toEqual({ range: 'day1', endDate: '2026-12-06' });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Hourly Heart Rate');
    });
    expect(container.textContent).toContain('6 Dec 2026');
    expect(container.textContent).not.toContain('6 Dec 2026 – 6 Dec 2026');
    expect(charts.created.at(-1)?.series.map((s) => s.label)).toEqual(['Time', 'Heart Rate']);

    await click(control(container, '7 Days'));
    expect(sent.at(-1)).toEqual({ range: 'days7', endDate: '2026-12-06' });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Daily Heart Rate');
    });

    await click(control(container, '4 Weeks'));
    expect(sent.at(-1)).toEqual({ range: 'weeks4', endDate: '2026-12-06' });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Daily Heart Rate');
    });
  });

  test('steps backward, enables Next and Today, and jumps back to today', async () => {
    const { container } = await openPage();

    await click(control(container, 'Previous year'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2025-12-06' });
    expect(control(container, 'Next year').getAttribute('aria-disabled')).not.toBe('true');
    expect(hasControl(container, 'Today')).toBe(true);

    await click(control(container, 'Previous year'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2024-12-06' });

    await click(control(container, 'Next year'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2025-12-06' });

    await click(control(container, 'Today'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2026-12-06' });
    expect(hasControl(container, 'Today')).toBe(false);
    expect(control(container, 'Next year').getAttribute('aria-disabled')).toBe('true');
  });

  test('supports All preset and Year selector for multi-year and single-year ranges', async () => {
    const { container } = await openPage();

    await click(control(container, 'All'));
    expect(sent.at(-1)).toEqual({ range: 'all', endDate: '2026-12-06' });
    expect(container.textContent).toContain('Monthly Averages');

    const yearTrigger = container.querySelector<HTMLElement>('[role="combobox"]');
    if (yearTrigger === null) throw new Error('No Year selector found');
    await click(yearTrigger);
    const year2025 = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (el) => el.textContent.trim() === '2025',
    );
    if (year2025 === undefined) throw new Error('No 2025 option found');
    await click(year2025);
    expect(sent.at(-1)).toEqual({
      range: 'custom',
      startDate: '2025-01-01',
      endDate: '2025-12-31',
    });
  });
});

describe('fallback banner, empty state, error state and appearance switching', () => {
  test('shows activities fallback info banner when source is activities_fallback', async () => {
    reply = ({ range, endDate }) => ({
      ...sampleSummary(range, endDate),
      source: 'activities_fallback',
    });
    const { container } = await openPage();
    expect(container.textContent).toContain(
      'Showing heart rate from recorded activities. Import a watch or watch backup with GARMIN/MONITOR files to include 24/7 resting heart rate.',
    );
    expect(charts.created).toHaveLength(1);
  });

  test('shows muted empty state card and dashes when source is empty', async () => {
    reply = ({ endDate }) => ({
      source: 'empty',
      granularity: 'weekly',
      startDate: '2025-12-08',
      endDate,
      availableYears: [],
      avgResting: null,
      avgHigh: null,
      points: [],
    });
    const { container } = await openPage();
    expect(container.textContent).toContain('No heart rate data in this period');
    expect(container.textContent).toContain('Avg Resting');
    expect(container.textContent).toContain('Avg High');
    expect(container.textContent).toContain('–');
    expect(charts.created).toHaveLength(0);
  });

  test('shows error banner when IPC fails', async () => {
    mockIPC(() => {
      throwValue({ kind: 'sqlite', message: 'Database unavailable.' });
    });
    const { container } = await openPage();
    expect(container.textContent).toContain('Database unavailable.');
  });

  test('redraws chart with dark-mode token colours when appearance switches', async () => {
    await openPage();
    expect(charts.created).toHaveLength(1);
    dark = true;
    act(() => {
      for (const listener of appearanceListeners) listener();
    });
    expect(charts.created).toHaveLength(2);
    expect(charts.created[0]?.destroyed).toBe(true);
    expect(charts.created[1]?.series[1]?.stroke).toBe('rgb(60, 150, 255)');
    expect(charts.created[1]?.series[2]?.stroke).toBe('rgb(255, 105, 97)');
  });
});

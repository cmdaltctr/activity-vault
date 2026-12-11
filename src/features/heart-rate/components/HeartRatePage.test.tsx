import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AbnormalHrEventRow } from '../../../ipc/bindings/AbnormalHrEventRow';
import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { HeartRateSummary } from '../../../ipc/bindings/HeartRateSummary';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { HeartRatePage } from './HeartRatePage';

interface ChartRecord {
  series: { label?: string; stroke?: unknown }[];
  data: unknown[];
  setCursor?: (u: { cursor: { idx: number | null } }) => void;
  hasMarkers: boolean;
  destroyed: boolean;
}

const charts = vi.hoisted(() => ({ created: [] as ChartRecord[] }));
vi.mock('uplot', () => ({
  default: class {
    static pxRatio = 1;
    width = 640;
    height = 260;
    record: ChartRecord;
    constructor(
      opts: {
        series: ChartRecord['series'];
        hooks?: {
          setCursor?: ((u: { cursor: { idx: number | null } }) => void)[];
          draw?: unknown[];
        };
      },
      data: unknown[],
    ) {
      const setCursor = opts.hooks?.setCursor?.[0];
      this.record = {
        series: opts.series,
        data,
        ...(setCursor === undefined ? {} : { setCursor }),
        hasMarkers: (opts.hooks?.draw?.length ?? 0) > 0,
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
    '--color-icon-warning': 'rgb(200, 120, 0)',
  },
  dark: {
    '--color-data-categorical-blue': 'rgb(60, 150, 255)',
    '--color-data-categorical-red': 'rgb(255, 105, 97)',
    '--color-text-secondary': 'rgb(180, 180, 180)',
    '--color-border': 'rgb(60, 60, 60)',
    '--color-icon-warning': 'rgb(255, 180, 60)',
  },
} as Record<'light' | 'dark', Record<string, string>>;

let dark = false;
const appearanceListeners = new Set<() => void>();
let sent: { range: HealthRange; endDate: string; startDate?: string }[] = [];
let reply: (args: { range: HealthRange; endDate: string; startDate?: string }) => HeartRateSummary;
let abnormalSent: { startDate: string; endDate: string }[] = [];
let abnormalEvents: AbnormalHrEventRow[] = [];

const realComputedStyle = window.getComputedStyle.bind(window);

// The start date and bucket size the mock replies with for each preset range.
const DEFAULT_STARTS: Record<HealthRange, string> = {
  day1: '2026-12-06',
  days7: '2026-11-30',
  weeks4: '2026-11-09',
  year1: '2025-12-08',
  all: '2024-01-01',
  custom: '2025-12-08',
};
const GRANULARITY: Record<HealthRange, HeartRateSummary['granularity']> = {
  day1: 'intraday',
  days7: 'daily',
  weeks4: 'daily',
  year1: 'weekly',
  all: 'monthly',
  custom: 'weekly',
};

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
  const resolvedStart = startDate ?? DEFAULT_STARTS[range];
  return {
    source: 'monitoring',
    granularity: GRANULARITY[range],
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
  abnormalSent = [];
  abnormalEvents = [];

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
    if (cmd === 'list_abnormal_hr_events') {
      abnormalSent.push(args as { startDate: string; endDate: string });
      return abnormalEvents;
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

describe('abnormal heart-rate alerts', () => {
  // 2026-12-06 14:21 UTC, inside the default 1 Year window (2025-12-08 to 2026-12-06).
  const alert: AbnormalHrEventRow = {
    calendarDate: '2026-12-06',
    eventUtc: Date.UTC(2026, 11, 6, 14, 21) / 1000,
    hrValue: 128,
    thresholdValue: null,
  };

  test('asks for alerts in the shown window and hides the card when there are none', async () => {
    const { container } = await openPage();
    expect(abnormalSent).toEqual([{ startDate: '2025-12-08', endDate: '2026-12-06' }]);
    expect(container.textContent).not.toContain('Abnormal Heart Rate Events');
    expect(container.textContent).not.toContain('Abnormal alert');
    expect(charts.created.at(-1)?.hasMarkers).toBe(false);
  });

  test('marks the chart and lists each alert with a dash for no threshold', async () => {
    abnormalEvents = [alert, { ...alert, eventUtc: alert.eventUtc - 3600, thresholdValue: 120 }];
    const { container } = await openPage();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Abnormal Heart Rate Events');
    });
    expect(container.textContent).toContain('Abnormal alert');
    expect(charts.created.at(-1)?.hasMarkers).toBe(true);
    const rows = [...container.querySelectorAll('tbody tr')].map((row) => row.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('6 Dec 2026');
    expect(rows[0]).toContain('128 bpm');
    expect(rows[0]).toContain('–');
    expect(rows[1]).toContain('120 bpm');
  });

  test('keeps the markers when the appearance redraws the chart', async () => {
    abnormalEvents = [alert];
    await openPage();
    await vi.waitFor(() => {
      expect(charts.created.at(-1)?.hasMarkers).toBe(true);
    });
    const before = charts.created.length;
    dark = true;
    act(() => {
      for (const listener of appearanceListeners) listener();
    });
    expect(charts.created).toHaveLength(before + 1);
    expect(charts.created.at(-1)?.hasMarkers).toBe(true);
  });
});

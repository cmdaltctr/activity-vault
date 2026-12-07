import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { StepsGrouping } from '../../../ipc/bindings/StepsGrouping';
import type { StepsSummary } from '../../../ipc/bindings/StepsSummary';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { StepsPage } from './StepsPage';

interface ChartRecord {
  series: { label?: string; fill?: unknown }[];
  data: unknown[];
  hooks?: { setCursor?: ((u: { cursor: { idx?: number | null } }) => void)[] } | undefined;
  destroyed: boolean;
}

const charts = vi.hoisted(() => ({ created: [] as ChartRecord[] }));
vi.mock('uplot', () => ({
  default: class {
    static paths = { bars: () => 'bars' };
    record: ChartRecord;
    constructor(
      opts: { series: ChartRecord['series']; hooks?: ChartRecord['hooks'] },
      data: unknown[],
    ) {
      this.record = { series: opts.series, data, hooks: opts.hooks, destroyed: false };
      charts.created.push(this.record);
    }
    setSize() {
      // jsdom has no layout to resize.
    }
    destroy() {
      this.record.destroyed = true;
    }
  },
}));

const COLOURS: Record<'light' | 'dark', Record<string, string>> = {
  light: {
    '--color-data-categorical-blue': 'rgb(1, 113, 227)',
    '--color-text-secondary': 'rgb(110, 110, 115)',
    '--color-border': 'rgb(210, 210, 215)',
  },
  dark: {
    '--color-data-categorical-blue': 'rgb(60, 150, 255)',
    '--color-text-secondary': 'rgb(160, 160, 168)',
    '--color-border': 'rgb(60, 60, 68)',
  },
};

interface StepsCall {
  range: HealthRange;
  endDate: string;
  grouping: StepsGrouping;
}

let dark = false;
const appearanceListeners = new Set<() => void>();
let sent: StepsCall[] = [];
let summaryReply: (args: StepsCall) => StepsSummary;

const realComputedStyle = window.getComputedStyle.bind(window);

function sampleSummary(overrides: Partial<StepsSummary> = {}): StepsSummary {
  return {
    source: 'monitoring',
    grouping: 'weekly',
    startDate: '2025-12-08',
    endDate: '2026-12-06',
    availableYears: [2026, 2025],
    totalSteps: 483_951,
    totalDistanceM: 371_160,
    avgDaily: 7_682,
    avgWeekly: 53_772,
    buckets: [
      { label: '8 Dec', date: '2025-12-08', hourOfDay: null, steps: 52_100, distanceM: 39_900 },
      { label: '15 Dec', date: '2025-12-15', hourOfDay: null, steps: 61_400, distanceM: 47_200 },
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
  summaryReply = (args) =>
    sampleSummary({
      grouping: args.range === 'all' ? 'monthly' : args.grouping,
    });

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
        // jsdom has no layout.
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
    if (cmd === 'get_steps_summary') {
      const typed = args as unknown as StepsCall;
      sent.push(typed);
      return summaryReply(typed);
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
  const rendered = await render(<StepsPage profileId="p1" />);
  await settle();
  return rendered;
}

describe('StepsPage defaults and KPI summary cards', () => {
  test('opens on 1 Year with Weekly Totals, displays date range and 4 bottom metrics', async () => {
    const { container } = await openPage();
    expect(container.textContent).toContain('Steps');
    expect(container.textContent).toContain('8 Dec 2025 – 6 Dec 2026');
    expect(container.textContent).toContain('Weekly Totals');
    expect(container.textContent).toContain('Total Steps');
    expect(container.textContent).toContain('483,951');
    expect(container.textContent).toContain('Total Distance');
    expect(container.textContent).toContain('371.16 km');
    expect(container.textContent).toContain('Avg Daily');
    expect(container.textContent).toContain('7,682');
    expect(container.textContent).toContain('Avg Weekly');
    expect(container.textContent).toContain('53,772');

    expect(sent).toEqual([{ range: 'year1', endDate: '2026-12-06', grouping: 'weekly' }]);
    expect(control(container, 'Next period').getAttribute('aria-disabled')).toBe('true');
    expect(hasControl(container, 'Today')).toBe(false);
  });
});

describe('range switching and Weekly/Monthly grouping toggle', () => {
  test('toggles Weekly Totals and Monthly Totals on 1 Year', async () => {
    const { container } = await openPage();
    await click(control(container, 'Monthly Totals'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2026-12-06', grouping: 'monthly' });
    expect(container.querySelector('h2')?.textContent).toBe('Monthly Totals');

    await click(control(container, 'Weekly Totals'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2026-12-06', grouping: 'weekly' });
    expect(container.querySelector('h2')?.textContent).toBe('Weekly Totals');
  });

  test('switches to 1 Day, 7 Days and 4 Weeks with daily grouping and hides year toggle', async () => {
    summaryReply = ({ range, endDate, grouping }) =>
      sampleSummary({
        grouping,
        startDate: range === 'day1' ? endDate : '2026-11-30',
        endDate,
      });

    const { container } = await openPage();
    await click(control(container, '1 Day'));
    expect(sent.at(-1)).toEqual({ range: 'day1', endDate: '2026-12-06', grouping: 'daily' });
    expect(container.textContent).toContain('6 Dec 2026');
    expect(container.textContent).not.toContain('–');
    expect(container.querySelector('h2')?.textContent).toBe('Hourly Totals');
    expect(hasControl(container, 'Weekly Totals')).toBe(false);
    expect(hasControl(container, 'Monthly Totals')).toBe(false);

    await click(control(container, '7 Days'));
    expect(sent.at(-1)).toEqual({ range: 'days7', endDate: '2026-12-06', grouping: 'daily' });
    expect(container.querySelector('h2')?.textContent).toBe('Daily Totals');

    await click(control(container, '4 Weeks'));
    expect(sent.at(-1)).toEqual({ range: 'weeks4', endDate: '2026-12-06', grouping: 'daily' });
    expect(container.querySelector('h2')?.textContent).toBe('Daily Totals');

    await click(control(container, '1 Year'));
    expect(hasControl(container, 'Weekly Totals')).toBe(true);
    expect(hasControl(container, 'Monthly Totals')).toBe(true);

    await click(control(container, 'All'));
    expect(sent.at(-1)).toEqual({ range: 'all', endDate: '2026-12-06', grouping: 'weekly' });
  });
});

describe('previous, next and Today navigation', () => {
  test('steps backward, enables next and Today, and returns to today', async () => {
    summaryReply = ({ endDate }) => sampleSummary({ startDate: '2024-12-09', endDate });
    const { container } = await openPage();

    await click(control(container, 'Previous period'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2025-12-06', grouping: 'weekly' });
    expect(control(container, 'Next period').getAttribute('aria-disabled')).not.toBe('true');
    expect(hasControl(container, 'Today')).toBe(true);

    await click(control(container, 'Previous period'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2024-12-06', grouping: 'weekly' });

    await click(control(container, 'Next period'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2025-12-06', grouping: 'weekly' });

    await click(control(container, 'Today'));
    expect(sent.at(-1)).toEqual({ range: 'year1', endDate: '2026-12-06', grouping: 'weekly' });
    expect(hasControl(container, 'Today')).toBe(false);
    expect(control(container, 'Next period').getAttribute('aria-disabled')).toBe('true');
  });
});

describe('data source notice, empty state and errors', () => {
  test('renders fallback info banner when source is activities_fallback', async () => {
    summaryReply = () => sampleSummary({ source: 'activities_fallback' });
    const { container } = await openPage();
    expect(container.textContent).toContain(
      'Showing steps from recorded foot activities. Import a watch or watch backup with GARMIN/MONITOR files to include all-day steps.',
    );
    expect(charts.created).toHaveLength(1);
  });

  test('renders muted empty state card and draws no chart when source is empty', async () => {
    summaryReply = () =>
      sampleSummary({
        source: 'empty',
        totalSteps: 0,
        totalDistanceM: 0,
        avgDaily: 0,
        avgWeekly: 0,
        buckets: [],
      });
    const { container } = await openPage();
    expect(container.textContent).toContain('No step data for this period');
    expect(container.textContent).not.toContain('Total Distance');
    expect(charts.created).toHaveLength(0);
  });

  test('renders error banner when IPC query fails', async () => {
    mockIPC(() => {
      throwValue({ kind: 'invalid_input', message: 'Open a profile first.' });
    });
    const { container } = await openPage();
    expect(container.textContent).toContain('Open a profile first.');
  });
});

describe('uPlot bar chart colours, hover readout and theme updates', () => {
  test('draws blue bar chart, updates hover readout, and redraws on dark mode switch', async () => {
    const { container } = await openPage();
    expect(charts.created).toHaveLength(1);
    const first = charts.created[0];
    expect(first?.series[1]?.label).toBe('Total Steps');
    expect(first?.series[1]?.fill).toBe('rgb(1, 113, 227)');

    act(() => {
      first?.hooks?.setCursor?.[0]?.({ cursor: { idx: 1 } });
    });
    expect(container.textContent).toContain('15 Dec · 61,400 steps · 47.20 km');

    dark = true;
    act(() => {
      for (const listener of appearanceListeners) listener();
    });
    expect(charts.created).toHaveLength(2);
    expect(charts.created[0]?.destroyed).toBe(true);
    expect(charts.created[1]?.series[1]?.fill).toBe('rgb(60, 150, 255)');
  });
});

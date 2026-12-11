import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { HydrationSummary } from '../../../ipc/bindings/HydrationSummary';
import type { SportMonthlyDistance } from '../../../ipc/bindings/SportMonthlyDistance';
import type { SportTotals } from '../../../ipc/bindings/SportTotals';
import type { TotalsPeriod } from '../../../ipc/bindings/TotalsPeriod';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { TotalsPage } from './TotalsPage';

// jsdom has no canvas, so uPlot is replaced by a stand-in that records each chart.
interface ChartRecord {
  series: { label?: string; fill?: unknown }[];
  data: unknown[];
  destroyed: boolean;
}
const charts = vi.hoisted(() => ({ created: [] as ChartRecord[] }));
vi.mock('uplot', () => ({
  default: class {
    static paths = { bars: () => 'bars' };
    record: ChartRecord;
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

// Synthetic colours: what the browser resolves a token to in each mode.
const COLOURS = {
  light: { '--color-data-categorical-blue': 'rgb(1, 113, 227)' },
  dark: { '--color-data-categorical-blue': 'rgb(60, 150, 255)' },
} as Record<'light' | 'dark', Record<string, string>>;

const noHydration: HydrationSummary = {
  hasData: false,
  granularity: 'daily',
  startDate: '2026-11-09',
  endDate: '2026-12-06',
  days: 0,
  avgIntakeMl: null,
  avgEstimatedSweatLossMl: null,
  avgMeasuredSweatLossMl: null,
  points: [],
};

let dark = false;
const appearanceListeners = new Set<() => void>();
let sent: [string, unknown][] = [];
let totalsReply: (period: TotalsPeriod) => SportTotals[];
let monthlyReply: SportMonthlyDistance[];
let hydrationReply: HydrationSummary;

const realComputedStyle = window.getComputedStyle.bind(window);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0)); // 6 December 2026, local
  dark = false;
  appearanceListeners.clear();
  charts.created = [];
  sent = [];
  totalsReply = () => [];
  monthlyReply = [];
  hydrationReply = noHydration;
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
  // Answers only for the token probe of tokens.ts; everything else gets jsdom's style.
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const name = /^var\((--[a-z0-9-]+)\)$/.exec((element as HTMLElement).style.color)?.[1];
    if (name === undefined) return realComputedStyle(element, pseudo);
    return { color: COLOURS[dark ? 'dark' : 'light'][name] ?? '' } as CSSStyleDeclaration;
  });
  mockIPC((cmd, args) => {
    sent.push([cmd, args]);
    if (cmd === 'get_totals') return totalsReply((args as { period: TotalsPeriod }).period);
    if (cmd === 'get_monthly_distance') return monthlyReply;
    if (cmd === 'get_hydration_summary') return hydrationReply;
    throw new Error(`unexpected command ${cmd}`);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const totalsSent = () => sent.filter(([cmd]) => cmd === 'get_totals').map(([, args]) => args);

function button(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')].find(
    (el) => el.getAttribute('aria-label') === label || el.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`no button "${label}"`);
  return found;
}

async function click(element: HTMLElement): Promise<void> {
  act(() => {
    element.click();
  });
  await settle();
}

async function openPage() {
  const rendered = await render(<TotalsPage profileId="p1" />);
  await settle();
  return rendered;
}

describe('opening the page (spec activity-totals, "Current month")', () => {
  test('shows the current local month and asks for its totals', async () => {
    const { container } = await openPage();
    expect(container.textContent).toContain('December 2026');
    expect(totalsSent()).toEqual([{ period: { kind: 'month', year: 2026, month: 12 } }]);
  });

  test('next is disabled on the current month', async () => {
    const { container } = await openPage();
    expect(button(container, 'Next month').getAttribute('aria-disabled')).toBe('true');
    await click(button(container, 'Next month'));
    expect(totalsSent()).toHaveLength(1);
  });
});

describe('navigation (spec "Previous month", "Year view")', () => {
  test('previous shows the month before, and next comes back', async () => {
    const { container } = await openPage();
    await click(button(container, 'Previous month'));
    expect(container.textContent).toContain('November 2026');
    expect(totalsSent().at(-1)).toEqual({ period: { kind: 'month', year: 2026, month: 11 } });
    expect(button(container, 'Next month').getAttribute('aria-disabled')).not.toBe('true');
    await click(button(container, 'Next month'));
    expect(container.textContent).toContain('December 2026');
  });

  test('the year view asks for the year, and previous goes a year back', async () => {
    const { container } = await openPage();
    await click(button(container, 'Year'));
    expect(totalsSent().at(-1)).toEqual({ period: { kind: 'year', year: 2026 } });
    expect(button(container, 'Next year').getAttribute('aria-disabled')).toBe('true');
    await click(button(container, 'Previous year'));
    expect(totalsSent().at(-1)).toEqual({ period: { kind: 'year', year: 2025 } });
    expect(sent).toContainEqual(['get_monthly_distance', { year: 2025 }]);
  });
});

describe('table and empty state', () => {
  test('an empty month says "No activities this month"', async () => {
    const { container } = await openPage();
    expect(container.textContent).toContain('No activities this month');
  });

  test('an empty year says "No activities this year"', async () => {
    const { container } = await openPage();
    await click(button(container, 'Year'));
    await vi.waitFor(() => {
      expect(container.textContent).toContain('No activities this year');
    });
  });

  test('All time queries full range, shows Overview heading, and hides monthly chart', async () => {
    totalsReply = () => [
      { sport: 'cycling', count: 33, distance: 442_210, movingTime: 90_000, ascent: 21_000 },
      { sport: 'walking', count: 31, distance: 135_910, movingTime: 70_000, ascent: 400 },
    ];
    monthlyReply = [{ sport: 'cycling', distance: [0, 0, 40_000, 0, 0, 0, 0, 0, 0, 0, 0, 0] }];
    const { container } = await openPage();
    expect(container.textContent).toContain('Overview');
    await click(button(container, 'All time'));
    expect(totalsSent().at(-1)).toEqual({
      period: { kind: 'range', from: '1970-01-01', to: '2099-12-31' },
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('442.2 km');
    });
    expect(container.textContent).not.toContain('Distance per month');
  });

  test('one row per sport, with a dash where yoga has no distance', async () => {
    totalsReply = () => [
      { sport: 'cycling', count: 3, distance: 42_000, movingTime: 7200, ascent: 310 },
      { sport: 'yoga', count: 10, distance: null, movingTime: 36_000, ascent: null },
    ];
    const { container } = await openPage();
    const rows = [...container.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );
    expect(rows).toEqual([
      ['Cycling', '3', '42.0 km', '2:00', '310 m'],
      ['Yoga', '10', '–', '10:00', '–'],
    ]);
    const badges = [...container.querySelectorAll('tbody tr td:first-child [data-variant]')];
    expect(badges.map((el) => el.getAttribute('data-variant'))).toEqual(['blue', 'purple']);
    expect(container.textContent).not.toContain('No activities this month');
  });

  test('a failed read shows the error message', async () => {
    mockIPC((cmd) => {
      if (cmd === 'get_totals') {
        throwValue({ kind: 'invalid_input', message: 'Open a profile first.' });
      }
      return [];
    });
    const { container } = await openPage();
    expect(container.textContent).toContain('Open a profile first.');
  });
});

describe('monthly chart (spec "Monthly chart", spec appearance)', () => {
  test('draws one series per sport with distance, in its sport colour', async () => {
    monthlyReply = [
      { sport: 'cycling', distance: [0, 0, 40_000, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { sport: 'yoga', distance: Array.from({ length: 12 }, () => 0) },
    ];
    await openPage();
    expect(charts.created).toHaveLength(1);
    const [chart] = charts.created;
    expect(chart?.series.map((s) => s.label)).toEqual(['Month', 'Cycling']);
    expect(chart?.series[1]?.fill).toBe('rgb(1, 113, 227)');
    expect(chart?.data).toHaveLength(2);
  });

  test('is drawn again in the new colours when macOS switches to dark', async () => {
    monthlyReply = [{ sport: 'cycling', distance: [0, 0, 40_000, 0, 0, 0, 0, 0, 0, 0, 0, 0] }];
    await openPage();
    dark = true;
    act(() => {
      for (const listener of appearanceListeners) listener();
    });
    expect(charts.created).toHaveLength(2);
    expect(charts.created[0]?.destroyed).toBe(true);
    expect(charts.created[1]?.series[1]?.fill).toBe('rgb(60, 150, 255)');
  });

  test('a year without distance draws no chart', async () => {
    await openPage();
    expect(charts.created).toHaveLength(0);
  });
});

describe('hydration card (task 4.2)', () => {
  test('is hidden when the profile has no hydration data', async () => {
    const { container } = await openPage();
    expect(sent).toContainEqual([
      'get_hydration_summary',
      { range: 'weeks4', endDate: '2026-12-06' },
    ]);
    expect(container.textContent).not.toContain('Hydration');
  });

  test('shows below the totals when the profile has hydration data', async () => {
    hydrationReply = { ...noHydration, hasData: true, days: 3, avgIntakeMl: 2100 };
    const { container } = await openPage();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Hydration');
    });
    expect(container.textContent).toContain('2,100 ml');
  });
});

import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { GearRow } from '../../../ipc/bindings/GearRow';
import type { TrainingFitnessSummary } from '../../../ipc/bindings/TrainingFitnessSummary';
import type { WeeklyTrainingReportRow } from '../../../ipc/bindings/WeeklyTrainingReportRow';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { TrainingFitnessPage } from './TrainingFitnessPage';

interface ChartRecord {
  series: { label?: string; stroke?: unknown }[];
  bands: unknown;
  data: unknown[];
  setCursor?: (u: { cursor: { idx: number | null } }) => void;
  destroyed: boolean;
}

const charts = vi.hoisted(() => ({ created: [] as ChartRecord[] }));
vi.mock('uplot', () => ({
  default: class {
    width = 640;
    record: ChartRecord;
    constructor(
      opts: {
        series: ChartRecord['series'];
        bands?: unknown;
        hooks?: { setCursor?: ((u: { cursor: { idx: number | null } }) => void)[] };
      },
      data: unknown[],
    ) {
      const setCursor = opts.hooks?.setCursor?.[0];
      this.record = {
        series: opts.series,
        bands: opts.bands,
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

const BLUE = { light: 'rgb(1, 113, 227)', dark: 'rgb(60, 150, 255)' };
let dark = false;
const appearanceListeners = new Set<() => void>();
let sent: Record<string, unknown>[] = [];
let summary: TrainingFitnessSummary;
let gear: GearRow[];
let weeks: WeeklyTrainingReportRow[];
const realComputedStyle = window.getComputedStyle.bind(window);

const SUMMARY: TrainingFitnessSummary = {
  sports: ['cycling', 'running'],
  sport: null,
  startDate: '2025-12-08',
  endDate: '2026-12-06',
  latestVo2Max: { date: '2026-11-30', sport: 'running', value: 52.4 },
  latestFitnessAge: { date: '2026-11-30', age: 36, description: null },
  latestStatus: {
    date: '2026-12-01',
    sport: 'running',
    status: 'PRODUCTIVE',
    fitnessLevelTrend: null,
    loadLevelTrend: null,
  },
  latestLoad: {
    date: '2026-12-01',
    sport: 'running',
    weeklyLoad: 900,
    tunnelMin: 400,
    tunnelMax: 800,
  },
  vo2MaxPoints: [
    { date: '2026-11-01', sport: 'running', value: 51 },
    { date: '2026-11-30', sport: 'running', value: 52.4 },
  ],
  loadPoints: [
    { date: '2026-11-24', sport: 'running', weeklyLoad: 600, tunnelMin: 400, tunnelMax: 800 },
    { date: '2026-12-01', sport: 'running', weeklyLoad: 900, tunnelMin: 400, tunnelMax: 800 },
  ],
  statusHistory: [],
  availableYears: [2024, 2023],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0));
  dark = false;
  appearanceListeners.clear();
  charts.created = [];
  sent = [];
  summary = SUMMARY;
  gear = [];
  weeks = [];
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
    const colour = name === '--color-data-categorical-blue' ? BLUE[dark ? 'dark' : 'light'] : '';
    return { color: colour } as CSSStyleDeclaration;
  });
  mockIPC((cmd, args) => {
    if (cmd === 'get_training_fitness_summary') {
      sent.push(args as Record<string, unknown>);
      return summary;
    }
    if (cmd === 'list_gear') return gear;
    if (cmd === 'list_weekly_training_reports') return weeks;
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

function tab(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('button, [role="tab"]')].find((el) =>
    el.textContent.includes(label),
  );
  if (found === undefined) throw new Error(`no tab "${label}"`);
  return found;
}

async function click(element: HTMLElement): Promise<void> {
  act(() => {
    element.click();
  });
  await settle();
}

async function openPage() {
  const rendered = await render(<TrainingFitnessPage profileId="p1" />);
  await settle();
  return rendered;
}

describe('Overview & Load', () => {
  test('rates VO2 Max with a gauge when sex and birth year are set', async () => {
    const { container } = await render(
      <TrainingFitnessPage profileId="p1" person={{ sex: 'male', birthYear: 1990 }} />,
    );
    await settle();
    const text = container.textContent;
    // 52.4 for a man aged 36 in 2026: Excellent is 48.3 to 54.0 in the 30–39 row.
    expect(text).toContain('Excellent');
    expect(text).toContain('VO2 Max rating');
    expect(text).toContain('which is excellent for men 30–39');
    expect(text).toContain('between the 80th and 95th percentile');
    expect(container.querySelector('[data-vo2-gauge]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="About VO2 Max ratings"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="About the load tunnel"]')).not.toBeNull();
  });

  test('shows no VO2 Max rating or gauge without sex and birth year', async () => {
    const { container } = await openPage();
    expect(container.textContent).not.toContain('VO2 Max rating');
    expect(container.querySelector('[data-vo2-gauge]')).toBeNull();
    expect(container.querySelector('button[aria-label="About VO2 Max ratings"]')).not.toBeNull();
  });

  test('asks for one year overall and shows the four tiles', async () => {
    const { container } = await openPage();
    expect(sent).toEqual([{ range: 'year1', endDate: '2026-12-06' }]);
    const text = container.textContent;
    for (const part of [
      'VO2 Max',
      '52.4',
      'Running, 30 Nov 2026',
      'Fitness Age',
      '36',
      'Training Status',
      'Productive',
      'Weekly Load vs Tunnel',
      '900',
      'Optimal 400–800, 1 Dec 2026',
      'Above tunnel',
    ]) {
      expect(text).toContain(part);
    }
  });

  test('draws the VO2 Max trend and the load over a shaded tunnel', async () => {
    await openPage();
    expect(charts.created).toHaveLength(2);
    const [vo2, load] = charts.created;
    expect(vo2?.series.map((s) => s.label)).toEqual(['Date', 'Running']);
    expect(load?.series.map((s) => s.label)).toEqual([
      'Date',
      'Optimal min',
      'Optimal max',
      'Load',
    ]);
    expect(load?.series[3]?.stroke).toBe(BLUE.light);
    expect(load?.bands).toHaveLength(1);
    expect(load?.data).toEqual([
      [0, 1],
      [400, 400],
      [800, 800],
      [600, 900],
    ]);
  });

  test('shows the hovered week in the chart header', async () => {
    const { container } = await openPage();
    act(() => {
      charts.created[1]?.setCursor?.({ cursor: { idx: 0 } });
    });
    expect(container.textContent).toContain('24 Nov 2026');
    expect(container.textContent).toContain('Load 600');
  });

  test('redraws the charts in the new colours when the appearance changes', async () => {
    await openPage();
    dark = true;
    act(() => {
      for (const listener of appearanceListeners) listener();
    });
    await settle();
    expect(charts.created.slice(0, 2).every((c) => c.destroyed)).toBe(true);
    expect(charts.created.at(-1)?.series[3]?.stroke).toBe(BLUE.dark);
  });

  test('switches range and steps back a period', async () => {
    const { container } = await openPage();
    await click(control(container, '4 Weeks'));
    await click(control(container, 'Previous 4 weeks'));
    expect(sent.slice(1)).toEqual([
      { range: 'weeks4', endDate: '2026-12-06' },
      { range: 'weeks4', endDate: '2026-11-08' },
    ]);
    await click(control(container, 'All'));
    expect(sent.at(-1)).toEqual({ range: 'all', endDate: '2026-12-06' });
    expect(() => control(container, 'Previous year')).toThrow();
  });

  test('picking a year asks for that whole year, like Heart Rate and Steps', async () => {
    const { container } = await openPage();
    const trigger = [...container.querySelectorAll<HTMLElement>('[role="combobox"]')].find((el) =>
      el.textContent.includes('All years'),
    );
    if (trigger === undefined) throw new Error('no Year picker');
    await click(trigger);
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (el) => el.textContent.trim() === '2023',
    );
    if (option === undefined) throw new Error('no 2023 option');
    await click(option);
    expect(sent.at(-1)).toEqual({
      range: 'custom',
      startDate: '2023-01-01',
      endDate: '2023-12-31',
    });
    expect(container.textContent).toContain('Start date');
  });

  test('shows an empty state when no training data exists', async () => {
    summary = {
      ...SUMMARY,
      sports: [],
      latestVo2Max: null,
      latestFitnessAge: null,
      latestStatus: null,
      latestLoad: null,
      vo2MaxPoints: [],
      loadPoints: [],
    };
    const { container } = await openPage();
    expect(container.textContent).toContain('No training data yet');
    expect(charts.created).toHaveLength(0);
  });

  test('says when the period has no charts', async () => {
    summary = { ...SUMMARY, vo2MaxPoints: [], loadPoints: [] };
    const { container } = await openPage();
    expect(container.textContent).toContain('No VO2 Max or training load in this period.');
  });

  test('shows the error message from Rust', async () => {
    mockIPC(() => throwValue({ kind: 'sqlite', message: 'Database unavailable.' }));
    const { container } = await openPage();
    expect(container.textContent).toContain('Database unavailable.');
  });
});

describe('Gear and Weekly Reports tabs', () => {
  test('lists gear with its status and distance', async () => {
    gear = [
      {
        gearKey: 'g1',
        displayName: 'Road shoes',
        makeName: 'Acme',
        modelName: 'Swift 2',
        gearType: 'Shoes',
        status: 'retired',
        retired: true,
        dateBegin: '2023-05-01',
        dateEnd: '2024-01-31',
        maxDistanceM: 800_000,
        reportedDistanceM: 412_345,
        reportedActivities: 61,
      },
    ];
    const { container } = await openPage();
    await click(tab(container, 'Gear'));
    for (const part of ['Road shoes', 'Acme Swift 2', 'Retired', '412.3 km', '1 May 2023']) {
      expect(container.textContent).toContain(part);
    }
  });

  test('filters gear by status and shows distance progress toward the limit', async () => {
    const shoe: GearRow = {
      gearKey: 'g1',
      displayName: 'Trail shoes',
      makeName: null,
      modelName: null,
      gearType: 'Shoes',
      status: 'active',
      retired: false,
      dateBegin: null,
      dateEnd: null,
      maxDistanceM: 800_000,
      reportedDistanceM: 400_000,
      reportedActivities: 10,
    };
    gear = [shoe, { ...shoe, gearKey: 'g2', displayName: 'Old bike', retired: true }];
    const { container } = await openPage();
    await click(tab(container, 'Gear'));
    expect(container.textContent).toContain('Trail shoes');
    expect(container.textContent).toContain('Old bike');
    const bar = container.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('50');

    await click(control(container, 'Active'));
    expect(container.textContent).toContain('Trail shoes');
    expect(container.textContent).not.toContain('Old bike');

    await click(control(container, 'Retired'));
    expect(container.textContent).not.toContain('Trail shoes');
    expect(container.textContent).toContain('Old bike');
  });

  test('lists weekly reports and shows empty states', async () => {
    weeks = [
      {
        weekStartDate: '2024-02-26',
        weekEndDate: '2024-03-03',
        activityCount: 4,
        distanceM: 42_195,
        durationS: 14_430,
        calories: 2_345,
      },
    ];
    const { container } = await openPage();
    await click(tab(container, 'Weekly Reports'));
    for (const part of ['26 Feb 2024 – 3 Mar 2024', '42.2 km', '4:01', '2,345 kcal']) {
      expect(container.textContent).toContain(part);
    }
    await click(tab(container, 'Gear'));
    expect(container.textContent).toContain('No gear yet');
  });
});

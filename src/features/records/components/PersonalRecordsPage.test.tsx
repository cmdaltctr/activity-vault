import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { PersonalRecordRow } from '../../../ipc/bindings/PersonalRecordRow';
import type { PersonalRecordsResponse } from '../../../ipc/bindings/PersonalRecordsResponse';
import type { PersonalRecordTabCounts } from '../../../ipc/bindings/PersonalRecordTabCounts';
import type { RecordPeriod } from '../../../ipc/bindings/RecordPeriod';
import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { PersonalRecordsPage } from './PersonalRecordsPage';

interface RecordsRequest {
  sportGroup: RecordSportGroup;
  period: RecordPeriod;
  referenceDate: string;
}

const TAB_COUNTS: PersonalRecordTabCounts = {
  steps: 2,
  running: 4,
  cycling: 2,
  poolSwimming: 1,
  strength: 0,
  yoga: 0,
};

const FIXTURES: Record<RecordSportGroup, PersonalRecordRow[]> = {
  steps: [
    {
      category: 'most_steps_day',
      label: 'Most Steps in a Day',
      value: 18_450,
      unit: 'steps',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: '2025-11-18',
    },
    {
      category: 'longest_streak',
      label: 'Longest Step Streak (Days)',
      value: 12,
      unit: 'steps',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: '2025-11-20',
    },
    {
      category: 'most_steps_month',
      label: 'Most Steps in a Month',
      value: null,
      unit: 'steps',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: null,
    },
  ],
  running: [
    {
      category: '1k',
      label: '1 km',
      value: 290,
      unit: 'duration',
      paceSpeedMps: 1000 / 290,
      activityId: 101,
      activitySport: 'running',
      localDate: '2025-11-18',
    },
    {
      category: '5k',
      label: '5K',
      value: 1535,
      unit: 'duration',
      paceSpeedMps: 5000 / 1535,
      activityId: 102,
      activitySport: 'running',
      localDate: '2025-10-04',
    },
    {
      category: 'half_marathon',
      label: 'Half Marathon',
      value: null,
      unit: 'duration',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: null,
    },
    {
      category: 'marathon',
      label: 'Marathon',
      value: null,
      unit: 'duration',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: null,
    },
    {
      category: 'longest_run',
      label: 'Longest Run',
      value: 10_020,
      unit: 'distance_km',
      paceSpeedMps: 10_020 / 3250,
      activityId: 103,
      activitySport: 'trail',
      localDate: '2025-09-12',
    },
  ],
  cycling: [
    {
      category: '40k',
      label: '40 km',
      value: 4615,
      unit: 'duration',
      paceSpeedMps: 31.2 / 3.6,
      activityId: 201,
      activitySport: 'cycling',
      localDate: '2025-08-15',
    },
    {
      category: 'biggest_climb',
      label: 'Biggest Climb',
      value: 1240,
      unit: 'elevation_m',
      paceSpeedMps: null,
      activityId: 202,
      activitySport: 'road',
      localDate: '2025-07-02',
    },
  ],
  pool_swimming: [
    {
      category: '100m',
      label: '100 m',
      value: 115,
      unit: 'duration',
      paceSpeedMps: 100 / 115,
      activityId: 301,
      activitySport: 'lap_swimming',
      localDate: '2025-06-20',
    },
    {
      category: 'longest_swim',
      label: 'Longest Swim',
      value: 1500,
      unit: 'distance_m',
      paceSpeedMps: 1500 / 1800,
      activityId: 302,
      activitySport: 'lap_swimming',
      localDate: '2025-06-21',
    },
  ],
  strength: [
    {
      category: 'longest_session',
      label: 'Longest Session',
      value: null,
      unit: 'duration',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: null,
    },
  ],
  yoga: [
    {
      category: 'longest_session',
      label: 'Longest Session',
      value: null,
      unit: 'duration',
      paceSpeedMps: null,
      activityId: null,
      activitySport: null,
      localDate: null,
    },
  ],
};

let sent: RecordsRequest[] = [];
let reply: (req: RecordsRequest) => PersonalRecordsResponse | Promise<PersonalRecordsResponse>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 7, 10, 0)); // 7 December 2026, local
  sent = [];
  reply = (req) => ({
    tabCounts: TAB_COUNTS,
    extraTabs: [],
    records: FIXTURES[req.sportGroup] ?? [],
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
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
  mockIPC((cmd, args) => {
    if (cmd === 'get_personal_records') {
      const req = args as unknown as RecordsRequest;
      sent.push(req);
      return reply(req);
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function bodyRows(container: HTMLElement): string[][] {
  return [...container.querySelectorAll('tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => td.textContent),
  );
}

function headerCells(container: HTMLElement): string[] {
  return [...container.querySelectorAll('thead th')].map((th) => th.textContent.trim());
}

/** Visible text of an element, skipping Astryx's aria-hidden bold-sizer duplicates. */
function visibleText(element: HTMLElement): string {
  const clone = element.cloneNode(true) as HTMLElement;
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return clone.textContent.trim();
}

function findTab(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) =>
    visibleText(el).startsWith(label),
  );
  if (found === undefined) throw new Error(`No tab "${label}"`);
  return found;
}

function findControl(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')].find(
    (el) => el.getAttribute('aria-label') === label || el.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`No control "${label}"`);
  return found;
}

async function click(element: HTMLElement): Promise<void> {
  act(() => {
    element.click();
  });
  await settle();
}

async function selectCategory(container: HTMLElement, optionLabel: string): Promise<void> {
  const trigger = container.querySelector<HTMLElement>('[role="combobox"]');
  if (trigger === null) throw new Error('No category Selector combobox found');
  await click(trigger);
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (el) => el.textContent.trim() === optionLabel,
  );
  if (option === undefined) throw new Error(`No category option "${optionLabel}"`);
  await click(option);
}

async function openPage(onOpenActivity = vi.fn()) {
  const rendered = await render(
    <PersonalRecordsPage profileId="p1" onOpenActivity={onOpenActivity} />,
  );
  await settle();
  await vi.waitFor(() => {
    expect(rendered.container.querySelector('[role="progressbar"]')).toBeNull();
  });
  return { ...rendered, onOpenActivity };
}

describe('PersonalRecordsPage', () => {
  test('defaults to Running and All Time, renders tab order, badges and blank unachieved rows', async () => {
    const { container } = await openPage();

    expect(container.textContent).toContain('Personal Records');
    expect(sent).toEqual([
      { sportGroup: 'running', period: 'all_time', referenceDate: '2026-12-07' },
    ]);

    const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
    // Only sport groups with achieved all-time records are shown (Strength = 0 is hidden).
    expect(tabs.map((tab) => visibleText(tab).replace(/\d+$/, '').trim())).toEqual([
      'Steps',
      'Running',
      'Cycling',
      'Pool Swimming',
    ]);
    expect(findTab(container, 'Running').getAttribute('aria-selected')).toBe('true');

    expect(visibleText(findTab(container, 'Steps'))).toBe('Steps2');
    expect(visibleText(findTab(container, 'Running'))).toBe('Running4');
    expect(visibleText(findTab(container, 'Cycling'))).toBe('Cycling2');
    expect(visibleText(findTab(container, 'Pool Swimming'))).toBe('Pool Swimming1');

    expect(headerCells(container)).toEqual(['Category', 'Record', 'Pace', 'Activity', 'Date']);
    expect(bodyRows(container)).toEqual([
      ['1 km', '4:50', '4:50 /km', 'Running', '18 Nov 2025'],
      ['5K', '25:35', '5:07 /km', 'Running', '4 Oct 2025'],
      ['Half Marathon', '', '', '', ''],
      ['Marathon', '', '', '', ''],
      ['Longest Run', '10.02 km', '5:24 /km', 'Trail running', '12 Sep 2025'],
    ]);
  });

  test('switches sport tabs and adjusts Pace/Speed columns cleanly', async () => {
    const { container } = await openPage();

    await click(findTab(container, 'Cycling'));
    await vi.waitFor(() => {
      expect(headerCells(container)).toEqual(['Category', 'Record', 'Speed', 'Activity', 'Date']);
    });
    expect(sent.at(-1)).toEqual({
      sportGroup: 'cycling',
      period: 'all_time',
      referenceDate: '2026-12-07',
    });
    expect(bodyRows(container)).toEqual([
      ['40 km', '1:16:55', '31.2 km/h', 'Cycling', '15 Aug 2025'],
      ['Biggest Climb', '1,240 m', '', 'Road cycling', '2 Jul 2025'],
    ]);

    await click(findTab(container, 'Pool Swimming'));
    await vi.waitFor(() => {
      expect(bodyRows(container)[0]?.[0]).toBe('100 m');
    });
    expect(headerCells(container)).toEqual(['Category', 'Record', 'Pace', 'Activity', 'Date']);
    expect(bodyRows(container)).toEqual([
      ['100 m', '1:55', '1:55 /100 m', 'Lap swimming', '20 Jun 2025'],
      ['Longest Swim', '1,500 m', '2:00 /100 m', 'Lap swimming', '21 Jun 2025'],
    ]);

    await click(findTab(container, 'Steps'));
    await vi.waitFor(() => {
      expect(bodyRows(container)[0]?.[0]).toBe('Most Steps in a Day');
    });
    expect(headerCells(container)).toEqual(['Category', 'Record', 'Activity', 'Date']);
    expect(bodyRows(container)).toEqual([
      ['Most Steps in a Day', '18,450 steps', 'Daily total', '18 Nov 2025'],
      ['Longest Step Streak (Days)', '12 days', 'Daily total', '20 Nov 2025'],
      ['Most Steps in a Month', '', '', ''],
    ]);
  });

  test('shows an empty state when a profile has zero records across all sports', async () => {
    reply = () => ({
      tabCounts: { steps: 0, running: 0, cycling: 0, poolSwimming: 0, strength: 0, yoga: 0 },
      extraTabs: [],
      records: [],
    });
    const { container } = await openPage();
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(container.textContent).toContain('No personal records yet');
  });

  test('switches time period via SegmentedControl (12 Weeks to All Time)', async () => {
    const { container } = await openPage();

    await click(findControl(container, '12 Weeks'));
    await vi.waitFor(() => {
      expect(sent.at(-1)).toEqual({
        sportGroup: 'running',
        period: 'weeks12',
        referenceDate: '2026-12-07',
      });
    });

    await click(findControl(container, '6 Months'));
    await vi.waitFor(() => {
      expect(sent.at(-1)?.period).toBe('months6');
    });

    await click(findControl(container, '1 Year'));
    await vi.waitFor(() => {
      expect(sent.at(-1)?.period).toBe('year1');
    });

    await click(findControl(container, 'All Time'));
    await vi.waitFor(() => {
      expect(sent.at(-1)?.period).toBe('all_time');
    });
  });

  test('filters by Achieved only or one canonical category, and resets on tab switch', async () => {
    const { container } = await openPage();

    await selectCategory(container, 'Achieved only');
    expect(bodyRows(container).map((row) => row[0])).toEqual(['1 km', '5K', 'Longest Run']);

    await selectCategory(container, '5K');
    expect(bodyRows(container)).toEqual([['5K', '25:35', '5:07 /km', 'Running', '4 Oct 2025']]);

    // Switching sport tabs resets the category filter back to All Categories.
    await click(findTab(container, 'Cycling'));
    await vi.waitFor(() => {
      expect(bodyRows(container)).toHaveLength(2);
    });
  });

  test('clicking an activity link calls onOpenActivity with its activityId', async () => {
    const { container, onOpenActivity } = await openPage();

    await click(findControl(container, 'Open Running activity for 5K'));
    expect(onOpenActivity).toHaveBeenCalledWith(102);

    await click(findControl(container, 'Open Trail running activity for Longest Run'));
    expect(onOpenActivity).toHaveBeenCalledWith(103);
  });

  test('shows Spinner while loading and Banner on IPC error', async () => {
    let resolvePending: ((value: PersonalRecordsResponse) => void) | undefined;
    reply = () =>
      new Promise<PersonalRecordsResponse>((resolve) => {
        resolvePending = resolve;
      });

    const { container } = await render(
      <PersonalRecordsPage profileId="p1" onOpenActivity={vi.fn()} />,
    );
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(container.textContent).toContain('Loading personal records');
    expect(container.querySelector('table')).toBeNull();

    act(() => {
      resolvePending?.({ tabCounts: TAB_COUNTS, extraTabs: [], records: FIXTURES.running ?? [] });
    });
    await settle();
    expect(container.querySelector('table')).not.toBeNull();
  });

  test('keeps tab badge counts visible while switching sport tabs without flickering', async () => {
    const { container } = await openPage();

    let resolveCycling: ((value: PersonalRecordsResponse) => void) | undefined;
    reply = () =>
      new Promise<PersonalRecordsResponse>((resolve) => {
        resolveCycling = resolve;
      });

    await click(findTab(container, 'Cycling'));

    // While the new sport tab is still loading, badges must remain visible so tabs do not jump.
    expect(visibleText(findTab(container, 'Steps'))).toBe('Steps2');
    expect(visibleText(findTab(container, 'Running'))).toBe('Running4');
    expect(visibleText(findTab(container, 'Cycling'))).toBe('Cycling2');
    expect(visibleText(findTab(container, 'Pool Swimming'))).toBe('Pool Swimming1');
    expect(container.querySelector('[role="progressbar"]')).toBeNull();

    act(() => {
      resolveCycling?.({ tabCounts: TAB_COUNTS, extraTabs: [], records: FIXTURES.cycling ?? [] });
    });
    await settle();
    expect(bodyRows(container)[0]?.[0]).toBe('40 km');
  });

  test('renders error Banner when IPC fails', async () => {
    mockIPC(() => throwValue({ kind: 'invalid_input', message: 'Open a profile first.' }));
    const { container } = await openPage();
    expect(container.textContent).toContain('Personal records could not load');
    expect(container.textContent).toContain('Open a profile first.');
    expect(container.querySelector('table')).toBeNull();
  });
});

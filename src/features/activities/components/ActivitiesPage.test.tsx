import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { DASH } from '../../../shared/lib/units';
import { ActivitiesPage } from './ActivitiesPage';

// Synthetic rows, newest first as vault-core returns them.
const ROWS: ActivityRow[] = [
  {
    id: 2,
    startTimeUtc: 1549001100,
    utcOffsetS: 3600,
    sport: 'cycling',
    subSport: null,
    distance: 12345,
    movingTime: 3720,
    elapsedTime: 4000,
    avgHeartRate: null,
    ascent: 120,
  },
  {
    id: 1,
    startTimeUtc: 1548914700,
    utcOffsetS: 0,
    sport: 'yoga',
    subSport: null,
    distance: 0,
    movingTime: 1800,
    elapsedTime: 1800,
    avgHeartRate: 90,
    ascent: null,
  },
];

function mockProfile(rows: ActivityRow[]) {
  mockIPC((cmd) => {
    if (cmd === 'list_activities') return rows;
    if (cmd === 'list_sports') return [...new Set(rows.map((row) => row.sport))];
    if (cmd === 'list_years') return rows.length === 0 ? [] : [2019];
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
}

/** The text of each body row's cells. */
function bodyRows(container: HTMLElement): string[][] {
  return [...container.querySelectorAll('tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => td.textContent),
  );
}

function button(container: HTMLElement, name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name,
  );
  if (found === undefined) throw new Error(`No button "${name}"`);
  return found;
}

beforeEach(() => {
  // Astryx inputs read matchMedia, which jsdom lacks.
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

describe('ActivitiesPage (spec activity-list)', () => {
  test('lists every activity newest first, with units and dashes', async () => {
    mockProfile(ROWS);
    const { container } = await render(<ActivitiesPage profileId="p1" onOpen={vi.fn()} />);
    await settle();
    expect(bodyRows(container)).toEqual([
      ['1 Feb 2019', '07:05', 'Cycling', '12.3 km', '1:02', DASH],
      ['31 Jan 2019', '06:05', 'Yoga', DASH, '0:30', '90 bpm'],
    ]);
  });

  test('choosing a row opens that activity ("Open")', async () => {
    mockProfile(ROWS);
    const onOpen = vi.fn();
    const { container } = await render(<ActivitiesPage profileId="p1" onOpen={onOpen} />);
    await settle();
    act(() => {
      button(container, 'Open Cycling on 1 Feb 2019').click();
    });
    expect(onOpen).toHaveBeenCalledWith(2);
  });

  test('a new profile says there are no activities and offers the import ("New profile")', async () => {
    mockProfile([]);
    const onImport = vi.fn();
    const { container } = await render(
      <ActivitiesPage profileId="p1" onOpen={vi.fn()} onImport={onImport} />,
    );
    await settle();
    expect(container.textContent).toContain('No activities yet');
    expect(container.textContent).toContain('A plugged-in watch is detected automatically.');
    expect(container.querySelector('table')).toBeNull();
    act(() => {
      button(container, 'Import folder or zip').click();
    });
    expect(onImport).toHaveBeenCalledOnce();
  });

  test('a failed read shows its message instead of the table', async () => {
    mockIPC(() => throwValue({ kind: 'invalid_input', message: 'Open a profile first.' }));
    const { container } = await render(<ActivitiesPage profileId="p1" onOpen={vi.fn()} />);
    await settle();
    expect(container.textContent).toContain('Open a profile first.');
    expect(container.querySelector('table')).toBeNull();
  });

  test('defaults to 10 rows per page, pages with Next, and toggles sort direction', async () => {
    const many: ActivityRow[] = Array.from({ length: 15 }, (_, i) => ({
      id: 15 - i,
      startTimeUtc: 1549001100 - i * 86_400,
      utcOffsetS: 0,
      sport: 'running',
      subSport: null,
      distance: (15 - i) * 1000,
      movingTime: 1800,
      elapsedTime: 1800,
      avgHeartRate: 140,
      ascent: 50,
    }));
    mockProfile(many);
    const { container } = await render(<ActivitiesPage profileId="p1" onOpen={vi.fn()} />);
    await settle();

    expect(bodyRows(container)).toHaveLength(10);
    expect(container.textContent).toContain('Showing 1 to 10 of 15');
    expect(bodyRows(container)[0]?.[3]).toBe('15.0 km');

    act(() => {
      button(container, 'Next').click();
    });
    await settle();
    expect(bodyRows(container)).toHaveLength(5);
    expect(container.textContent).toContain('Showing 11 to 15 of 15');

    act(() => {
      button(container, 'Newest first').click();
    });
    await settle();
    expect(bodyRows(container)).toHaveLength(10);
    expect(bodyRows(container)[0]?.[3]).toBe('1.0 km');
  });
});

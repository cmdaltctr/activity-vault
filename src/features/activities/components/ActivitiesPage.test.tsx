import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { DASH } from '../../../shared/lib/units';
import { useExpandedGroups } from '../hooks/use-expanded-groups';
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
    multisport: null,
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
    multisport: null,
  },
];

/** Leg `index` of a synthetic triathlon file whose leg 0 has id 20, starting 2 Feb 2019. */
function leg(index: number, sport: string, distance: number | null, movingTime: number) {
  return {
    id: 20 + index,
    startTimeUtc: 1549090800 + index * 1800,
    utcOffsetS: 0,
    sport,
    subSport: null,
    distance,
    movingTime,
    elapsedTime: movingTime,
    avgHeartRate: null,
    ascent: null,
    multisport: { kind: 'triathlon', firstLegId: 20, legCount: 5, sessionIndex: index },
  } satisfies ActivityRow;
}

// Newest leg first, as vault-core returns the list.
const TRIATHLON: ActivityRow[] = [
  leg(4, 'running', 10_000, 2700),
  leg(3, 'transition', null, 60),
  leg(2, 'cycling', 40_000, 4200),
  leg(1, 'transition', null, 120),
  leg(0, 'open_water', 1500, 1800),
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

// Holds the open groups the way the profile frame does, and can hide the list (as opening an
// activity does) and show it again.
function ListHarness({
  onOpen,
  onImport,
}: {
  onOpen: (id: number) => void;
  onImport?: () => void;
}) {
  const [expandedGroups, setExpandedGroups] = useExpandedGroups();
  const [isShown, setIsShown] = useState(true);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIsShown((shown) => !shown);
        }}
      >
        Toggle page
      </button>
      {isShown && (
        <ActivitiesPage
          profileId="p1"
          onOpen={onOpen}
          {...(onImport === undefined ? {} : { onImport })}
          expandedGroups={expandedGroups}
          onExpandedGroupsChange={setExpandedGroups}
        />
      )}
    </>
  );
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
    const { container } = await render(<ListHarness onOpen={vi.fn()} />);
    await settle();
    expect(bodyRows(container)).toEqual([
      ['1 Feb 2019', '07:05', 'Cycling', '12.3 km', '1:02', DASH],
      ['31 Jan 2019', '06:05', 'Yoga', DASH, '0:30', '90 bpm'],
    ]);
  });

  test('choosing a row opens that activity ("Open")', async () => {
    mockProfile(ROWS);
    const onOpen = vi.fn();
    const { container } = await render(<ListHarness onOpen={onOpen} />);
    await settle();
    act(() => {
      button(container, 'Open Cycling on 1 Feb 2019').click();
    });
    expect(onOpen).toHaveBeenCalledWith(2);
  });

  test('a new profile says there are no activities and offers the import ("New profile")', async () => {
    mockProfile([]);
    const onImport = vi.fn();
    const { container } = await render(<ListHarness onOpen={vi.fn()} onImport={onImport} />);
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
    const { container } = await render(<ListHarness onOpen={vi.fn()} />);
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
      multisport: null,
    }));
    mockProfile(many);
    const { container } = await render(<ListHarness onOpen={vi.fn()} />);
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

describe('ActivitiesPage multisport rows (add-multisport-activities D9)', () => {
  test('a triathlon file is one row named "Triathlon" with summed values ("Triathlon as one row")', async () => {
    mockProfile([...TRIATHLON, ...ROWS]);
    const { container } = await render(<ListHarness onOpen={vi.fn()} />);
    await settle();
    expect(bodyRows(container)).toEqual([
      ['2 Feb 2019', '07:00', 'Triathlon', '51.5 km', '2:28', DASH],
      ['1 Feb 2019', '07:05', 'Cycling', '12.3 km', '1:02', DASH],
      ['31 Jan 2019', '06:05', 'Yoga', DASH, '0:30', '90 bpm'],
    ]);
    expect(container.textContent).toContain('3 activities');
    const expand = button(container, 'Expand Triathlon on 2 Feb 2019');
    expect(expand.getAttribute('aria-expanded')).toBe('false');
  });

  test('expanding the row shows the five legs in order, and a leg opens its page ("Expand to the legs")', async () => {
    mockProfile(TRIATHLON);
    const onOpen = vi.fn();
    const { container } = await render(<ListHarness onOpen={onOpen} />);
    await settle();
    act(() => {
      button(container, 'Expand Triathlon on 2 Feb 2019').click();
    });
    await settle();
    expect(bodyRows(container).map((cells) => [cells[2], cells[3], cells[4]])).toEqual([
      ['Triathlon', '51.5 km', '2:28'],
      ['Open water swimming', '1.5 km', '0:30'],
      ['Transition', DASH, '0:02'],
      ['Cycling', '40.0 km', '1:10'],
      ['Transition', DASH, '0:01'],
      ['Running', '10.0 km', '0:45'],
    ]);
    expect(
      button(container, 'Collapse Triathlon on 2 Feb 2019').getAttribute('aria-expanded'),
    ).toBe('true');
    act(() => {
      button(container, 'Open Cycling on 2 Feb 2019').click();
    });
    expect(onOpen).toHaveBeenCalledWith(22);
    act(() => {
      button(container, 'Collapse Triathlon on 2 Feb 2019').click();
    });
    await settle();
    expect(bodyRows(container)).toHaveLength(1);
  });

  test('a group opened before leaving the list is still open when the list comes back', async () => {
    mockProfile(TRIATHLON);
    const { container } = await render(<ListHarness onOpen={vi.fn()} />);
    await settle();
    act(() => {
      button(container, 'Expand Triathlon on 2 Feb 2019').click();
    });
    await settle();
    act(() => {
      button(container, 'Toggle page').click();
    });
    act(() => {
      button(container, 'Toggle page').click();
    });
    await settle();
    expect(
      button(container, 'Collapse Triathlon on 2 Feb 2019').getAttribute('aria-expanded'),
    ).toBe('true');
    expect(bodyRows(container)).toHaveLength(6);
  });

  test('a lone leg left by a sport filter is an ordinary row with a "Triathlon" badge ("Sport filter shows the leg")', async () => {
    // What vault-core returns for the "Running" filter: only the running leg.
    mockProfile([leg(4, 'running', 10_000, 2700)]);
    const onOpen = vi.fn();
    const { container } = await render(<ListHarness onOpen={onOpen} />);
    await settle();
    expect(bodyRows(container)).toEqual([
      ['2 Feb 2019', '09:00', 'RunningTriathlon', '10.0 km', '0:45', DASH],
    ]);
    expect(container.querySelector('table button[aria-expanded]')).toBeNull();
    act(() => {
      button(container, 'Open Running on 2 Feb 2019').click();
    });
    expect(onOpen).toHaveBeenCalledWith(24);
  });
});

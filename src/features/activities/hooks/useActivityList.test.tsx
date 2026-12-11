import { mockIPC } from '@tauri-apps/api/mocks';
import { act, useEffect } from 'react';
import { beforeEach, describe, expect, test } from 'vitest';

import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { ALL } from '../lib/filters';
import { useActivityList, type ActivityList } from './useActivityList';

let latest: ActivityList | undefined;
let filtersSent: unknown[];

/** Hands the hook's latest result to the test after each render. */
function Probe({ profileId }: { profileId: string }) {
  const list = useActivityList(profileId);
  useEffect(() => {
    latest = list;
  });
  return null;
}

function current(): ActivityList {
  if (latest === undefined) throw new Error('Probe has not rendered');
  return latest;
}

beforeEach(() => {
  latest = undefined;
  filtersSent = [];
  mockIPC((cmd, payload) => {
    if (cmd === 'list_activities') {
      filtersSent.push((payload as { filter: unknown }).filter);
      return [];
    }
    if (cmd === 'list_sports') return ['cycling', 'yoga'];
    if (cmd === 'list_years') return [2019, 2020];
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
});

describe('useActivityList', () => {
  test('first lists every activity, with no filter', async () => {
    await render(<Probe profileId="p1" />);
    await settle();
    expect(filtersSent).toEqual([{}]);
    expect(current().rows).toEqual([]);
    expect(current().isFiltered).toBe(false);
  });

  test('offers only the profile sports and years', async () => {
    await render(<Probe profileId="p1" />);
    await settle();
    expect(current().sportOptions.map((o) => o.label)).toEqual(['All sports', 'Cycling', 'Yoga']);
    expect(current().yearOptions.map((o) => o.label)).toEqual(['All years', '2020', '2019']);
  });

  test('picking a sport, a year and a range re-queries with all three', async () => {
    await render(<Probe profileId="p1" />);
    await settle();
    act(() => {
      current().setSport('cycling');
      current().setYear('2019');
      current().setRange({ start: '2019-03-01', end: '2019-03-31' });
    });
    await settle();
    expect(filtersSent.at(-1)).toEqual({
      sport: 'cycling',
      year: 2019,
      from: '2019-03-01',
      to: '2019-03-31',
    });
    expect(current().isFiltered).toBe(true);
  });

  test('"All sports" and "All years" remove those filters', async () => {
    await render(<Probe profileId="p1" />);
    await settle();
    act(() => {
      current().setSport('cycling');
      current().setYear('2019');
    });
    await settle();
    act(() => {
      current().setSport(ALL);
      current().setYear(ALL);
    });
    await settle();
    expect(filtersSent.at(-1)).toEqual({});
    expect(current().isFiltered).toBe(false);
  });

  test('clearing the filters lists everything again', async () => {
    await render(<Probe profileId="p1" />);
    await settle();
    act(() => {
      current().setYear('2020');
    });
    await settle();
    expect(filtersSent.at(-1)).toEqual({ year: 2020 });
    act(() => {
      current().clearFilters();
    });
    await settle();
    expect(current().filters).toEqual({
      sport: null,
      year: null,
      range: { start: null, end: null },
    });
    expect(current().isFiltered).toBe(false);
  });

  test('a failed list read reaches the page as an error with its message', async () => {
    mockIPC((cmd) => {
      if (cmd === 'list_activities') {
        return throwValue({ kind: 'invalid_input', message: 'Open a profile first.' });
      }
      return [];
    });
    await render(<Probe profileId="p1" />);
    await settle();
    expect(current().error?.message).toBe('Open a profile first.');
  });
});

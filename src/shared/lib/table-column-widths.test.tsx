import { Button } from '@astryxdesign/core/Button';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { render } from '../../test/render';
import {
  DEFAULT_MAX_COLUMN_WIDTH,
  DEFAULT_MIN_COLUMN_WIDTH,
  clampColumnWidth,
  resetTableColumnWidth,
  setTableColumnWidth,
  storageKeyForTable,
  useTableColumnWidths,
} from './table-column-widths';

function WidthProbe({ tableId }: { tableId: string }) {
  const widths = useTableColumnWidths(tableId);
  return (
    <>
      <output data-testid="widths">{JSON.stringify(widths)}</output>
      <Button
        label="Set sport"
        onClick={() => {
          setTableColumnWidth(tableId, 'sport', 240);
        }}
      />
      <Button
        label="Reset sport"
        onClick={() => {
          resetTableColumnWidth(tableId, 'sport');
        }}
      />
    </>
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('clampColumnWidth', () => {
  test('rounds fractional widths and clamps to min and max bounds', () => {
    expect(clampColumnWidth(120.6, 64, 640)).toBe(121);
    expect(clampColumnWidth(40, 64, 640)).toBe(64);
    expect(clampColumnWidth(900, 64, 640)).toBe(640);
    expect(clampColumnWidth(Number.NaN, 80, 500)).toBe(80);
  });

  test('exports default min and max bounds', () => {
    expect(DEFAULT_MIN_COLUMN_WIDTH).toBe(64);
    expect(DEFAULT_MAX_COLUMN_WIDTH).toBe(640);
  });
});

describe('useTableColumnWidths', () => {
  test('persists widths per table to localStorage and restores them across remounts', async () => {
    const first = await render(<WidthProbe tableId="totals" />);
    expect(first.container.querySelector('[data-testid="widths"]')?.textContent).toBe('{}');

    const [setBtn] = [...first.container.querySelectorAll('button')];
    act(() => {
      setBtn?.click();
    });
    expect(first.container.querySelector('[data-testid="widths"]')?.textContent).toBe(
      '{"sport":240}',
    );
    expect(window.localStorage.getItem(storageKeyForTable('totals'))).toBe('{"sport":240}');
    first.unmount();

    // A fresh mount (simulating an app restart) reads the saved width back.
    const second = await render(<WidthProbe tableId="totals" />);
    expect(second.container.querySelector('[data-testid="widths"]')?.textContent).toBe(
      '{"sport":240}',
    );

    const [, resetBtn] = [...second.container.querySelectorAll('button')];
    act(() => {
      resetBtn?.click();
    });
    expect(second.container.querySelector('[data-testid="widths"]')?.textContent).toBe('{}');
    expect(window.localStorage.getItem(storageKeyForTable('totals'))).toBeNull();
    second.unmount();
  });

  test('isolates persisted widths between different table IDs', async () => {
    window.localStorage.setItem(storageKeyForTable('totals'), JSON.stringify({ sport: 220 }));
    window.localStorage.setItem(storageKeyForTable('activities'), JSON.stringify({ date: 155 }));

    const totals = await render(<WidthProbe tableId="totals" />);
    const activities = await render(<WidthProbe tableId="activities" />);
    expect(totals.container.querySelector('[data-testid="widths"]')?.textContent).toBe(
      '{"sport":220}',
    );
    expect(activities.container.querySelector('[data-testid="widths"]')?.textContent).toBe(
      '{"date":155}',
    );
    totals.unmount();
    activities.unmount();
  });

  test('ignores malformed JSON and invalid width entries', async () => {
    window.localStorage.setItem(storageKeyForTable('totals'), '{not-json');
    const bad = await render(<WidthProbe tableId="totals" />);
    expect(bad.container.querySelector('[data-testid="widths"]')?.textContent).toBe('{}');
    bad.unmount();

    window.localStorage.setItem(
      storageKeyForTable('totals'),
      JSON.stringify({ sport: 210, badStr: '100', zero: 0, negative: -50, inf: null }),
    );
    const mixed = await render(<WidthProbe tableId="totals" />);
    expect(mixed.container.querySelector('[data-testid="widths"]')?.textContent).toBe(
      '{"sport":210}',
    );
    mixed.unmount();
  });

  test('falls back safely in memory when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    const { container, unmount } = await render(<WidthProbe tableId="fallback-test" />);
    expect(container.querySelector('[data-testid="widths"]')?.textContent).toBe('{}');

    const [setBtn, resetBtn] = [...container.querySelectorAll('button')];
    act(() => {
      setBtn?.click();
    });
    expect(container.querySelector('[data-testid="widths"]')?.textContent).toBe('{"sport":240}');

    act(() => {
      resetBtn?.click();
    });
    expect(container.querySelector('[data-testid="widths"]')?.textContent).toBe('{}');
    unmount();
  });
});

import { Table } from '@astryxdesign/core/Table';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { render } from '../../test/render';
import { storageKeyForTable } from './table-column-widths';
import { useResizableTable, type ResizableColumnSpec } from './use-resizable-table';

interface Row extends Record<string, unknown> {
  id: string;
  sport: string;
  count: string;
  ascent: string;
}

const ROWS: Row[] = [
  { id: '1', sport: 'Cycling', count: '4', ascent: '30 m' },
  { id: '2', sport: 'Yoga', count: '6', ascent: '–' },
];

const SPECS: readonly ResizableColumnSpec<Row>[] = [
  { key: 'sport', header: 'Sport', defaultWidth: 180, minWidth: 96 },
  { key: 'count', header: 'Activities', defaultWidth: 96, minWidth: 72, align: 'end' },
  { key: 'ascent', header: 'Ascent', defaultWidth: 96, minWidth: 72, align: 'end' },
];

function Harness({ tableId = 'test-table' }: { tableId?: string }) {
  const { columns, plugin, tableWidth, cardWidth } = useResizableTable(tableId, SPECS);
  return (
    <>
      <output data-testid="table-width">{String(tableWidth)}</output>
      <output data-testid="card-width">{cardWidth}</output>
      <Table<Row>
        data={ROWS}
        columns={columns}
        idKey="id"
        textOverflow="truncate"
        plugins={{ columnResize: plugin }}
      />
    </>
  );
}

function firePointer(target: EventTarget, type: string, clientX: number, button = 0): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button });
  target.dispatchEvent(event);
}

function fireKey(target: EventTarget, key: string, shiftKey = false): void {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, shiftKey });
  target.dispatchEvent(event);
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe('useResizableTable', () => {
  test('renders relaxed pixel widths by default instead of stretching full width', async () => {
    const { container, unmount } = await render(<Harness />);
    expect(container.querySelector('[data-testid="table-width"]')?.textContent).toBe('372');
    expect(container.querySelector('[data-testid="card-width"]')?.textContent).toBe(
      'calc(372px + 2 * var(--border-width))',
    );

    const table = container.querySelector<HTMLTableElement>('table');
    expect(table?.style.width).toBe('372px');

    const ths = [...container.querySelectorAll<HTMLTableCellElement>('thead th')];
    expect(ths.map((th) => th.style.width)).toEqual(['180px', '96px', '96px']);
    // Header text stays clean (resize handles add no visible text).
    expect(ths.map((th) => th.textContent.trim())).toEqual(['Sport', 'Activities', 'Ascent']);
    unmount();
  });

  test('drags any column including the last column independently, saves to localStorage, and restores after remount', async () => {
    const first = await render(<Harness tableId="totals" />);
    const handles = [
      ...first.container.querySelectorAll<HTMLElement>('[data-av-col-resize-handle]'),
    ];
    expect(handles).toHaveLength(3);
    expect(handles[2]?.getAttribute('data-av-last')).toBe('true');

    // Drag the first column wider by +45 px.
    act(() => {
      firePointer(handles[0] as HTMLElement, 'pointerdown', 100);
      firePointer(window, 'pointermove', 145);
    });
    expect(first.container.querySelector('[data-testid="table-width"]')?.textContent).toBe('417');
    expect(first.container.querySelector<HTMLTableElement>('table')?.style.width).toBe('417px');

    act(() => {
      firePointer(window, 'pointerup', 145);
    });
    expect(window.localStorage.getItem(storageKeyForTable('totals'))).toBe('{"sport":225}');

    // Drag the LAST column wider by +30 px — must also resize and persist independently.
    act(() => {
      firePointer(handles[2] as HTMLElement, 'pointerdown', 300);
      firePointer(window, 'pointermove', 330);
      firePointer(window, 'pointerup', 330);
    });
    expect(first.container.querySelector('[data-testid="table-width"]')?.textContent).toBe('447');
    expect(window.localStorage.getItem(storageKeyForTable('totals'))).toBe(
      '{"sport":225,"ascent":126}',
    );
    first.unmount();

    // Fresh mount restores both resized widths while untouched middle column keeps its default.
    const second = await render(<Harness tableId="totals" />);
    expect(second.container.querySelector('[data-testid="table-width"]')?.textContent).toBe('447');
    const ths = [...second.container.querySelectorAll<HTMLTableCellElement>('thead th')];
    expect(ths.map((th) => th.style.width)).toEqual(['225px', '96px', '126px']);
    second.unmount();
  });

  test('clamps drags to column minWidth and resets to default on double-click', async () => {
    const { container, unmount } = await render(<Harness tableId="clamp-reset" />);
    const sportHandle = container.querySelector<HTMLElement>('[data-av-col-resize-handle]');
    expect(sportHandle).not.toBeNull();

    // Drag way left past minWidth (96 px).
    act(() => {
      firePointer(sportHandle as HTMLElement, 'pointerdown', 200);
      firePointer(window, 'pointermove', 0);
      firePointer(window, 'pointerup', 0);
    });
    expect(container.querySelector<HTMLTableCellElement>('thead th')?.style.width).toBe('96px');
    expect(window.localStorage.getItem(storageKeyForTable('clamp-reset'))).toBe('{"sport":96}');

    // Double-click resets back to default (180 px) and clears storage.
    act(() => {
      sportHandle?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector<HTMLTableCellElement>('thead th')?.style.width).toBe('180px');
    expect(window.localStorage.getItem(storageKeyForTable('clamp-reset'))).toBeNull();
    unmount();
  });

  test('supports keyboard resizing with Arrow, Shift+Arrow, Home, and End', async () => {
    const { container, unmount } = await render(<Harness tableId="keyboard" />);
    const sportHandle = container.querySelector<HTMLElement>('[data-av-col-resize-handle]');
    expect(sportHandle?.getAttribute('role')).toBe('separator');

    act(() => {
      fireKey(sportHandle as HTMLElement, 'ArrowRight');
    });
    expect(container.querySelector<HTMLTableCellElement>('thead th')?.style.width).toBe('190px');

    act(() => {
      fireKey(sportHandle as HTMLElement, 'ArrowLeft', true);
    });
    expect(container.querySelector<HTMLTableCellElement>('thead th')?.style.width).toBe('150px');

    act(() => {
      fireKey(sportHandle as HTMLElement, 'Home');
    });
    expect(container.querySelector<HTMLTableCellElement>('thead th')?.style.width).toBe('96px');

    act(() => {
      fireKey(sportHandle as HTMLElement, 'End');
    });
    expect(container.querySelector<HTMLTableCellElement>('thead th')?.style.width).toBe('180px');
    unmount();
  });
});

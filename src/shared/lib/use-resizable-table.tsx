// Excel-style independent column resizing for Astryx Table with persistent widths (TDR-013).
// Unlike Astryx's built-in useTableColumnResize (which keeps tables full-width and leaves
// the last column unresizable), each column here owns a relaxed pixel width, grows or shrinks
// the table directly on drag, and persists overrides per table to localStorage.
import { pixel, type TableColumn, type TablePlugin } from '@astryxdesign/core/Table';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { ColumnResizeHandle, type ColumnBounds } from '../ui/ColumnResizeHandle';
import {
  DEFAULT_MAX_COLUMN_WIDTH,
  DEFAULT_MIN_COLUMN_WIDTH,
  clampColumnWidth,
  setTableColumnWidth,
  useTableColumnWidths,
} from './table-column-widths';

export interface ResizableColumnSpec<T extends Record<string, unknown>> extends Omit<
  TableColumn<T>,
  'width'
> {
  /** Relaxed default width in pixels before the user resizes the column. */
  defaultWidth: number;
  /** Minimum draggable width in pixels (defaults to 64). */
  minWidth?: number;
  /** Maximum draggable width in pixels (defaults to 640). */
  maxWidth?: number;
}

interface ResizableTableResult<T extends Record<string, unknown>> {
  columns: TableColumn<T>[];
  plugin: TablePlugin<T>;
  /** Exact sum of currently visible column widths in pixels. */
  tableWidth: number;
  /** CSS width string matching an Astryx Card (table width plus both Card borders). */
  cardWidth: string;
}

interface LiveDrag {
  key: string;
  width: number;
}

interface DragSessionInput {
  tableId: string;
  columnKey: string;
  startWidth: number;
  bounds: ColumnBounds;
  event: ReactPointerEvent<HTMLElement>;
  onMoveWidth: (width: number) => void;
  onEnd: () => void;
}

function toTableColumn<T extends Record<string, unknown>>(
  spec: ResizableColumnSpec<T>,
  width: number,
): TableColumn<T> {
  return {
    key: spec.key,
    ...(spec.header === undefined ? {} : { header: spec.header }),
    ...(spec.align === undefined ? {} : { align: spec.align }),
    ...(spec.resizable === undefined ? {} : { resizable: spec.resizable }),
    ...(spec.sortable === undefined ? {} : { sortable: spec.sortable }),
    ...(spec.filter === undefined ? {} : { filter: spec.filter }),
    ...(spec.renderCell === undefined ? {} : { renderCell: spec.renderCell }),
    width: pixel(width),
  };
}

function beginColumnDrag(input: DragSessionInput): () => void {
  const { tableId, columnKey, startWidth, bounds, event, onMoveWidth, onEnd } = input;
  const handle = event.currentTarget;
  const table = handle.closest('table');
  const rtl = window.getComputedStyle(handle).direction === 'rtl' ? -1 : 1;
  const startX = event.clientX;
  const prevCursor = document.body.style.cursor;
  const prevUserSelect = document.body.style.userSelect;
  let latestWidth = startWidth;

  if (table !== null) {
    const height = Math.round(table.getBoundingClientRect().height);
    if (height > 0) table.style.setProperty('--av-table-resize-height', `${String(height)}px`);
  }
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    document.body.style.cursor = prevCursor;
    document.body.style.userSelect = prevUserSelect;
    table?.style.removeProperty('--av-table-resize-height');
  };

  const widthFor = (clientX: number) =>
    clampColumnWidth(startWidth + (clientX - startX) * rtl, bounds.minWidth, bounds.maxWidth);

  const onMove = (moveEvent: PointerEvent) => {
    const next = widthFor(moveEvent.clientX);
    if (next === latestWidth) return;
    latestWidth = next;
    onMoveWidth(next);
  };

  const onUp = (upEvent: PointerEvent) => {
    const finalWidth = widthFor(upEvent.clientX);
    cleanup();
    onEnd();
    if (finalWidth !== startWidth) setTableColumnWidth(tableId, columnKey, finalWidth);
  };

  const onCancel = () => {
    cleanup();
    onEnd();
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  return cleanup;
}

function resolveColumns<T extends Record<string, unknown>>(
  specs: readonly ResizableColumnSpec<T>[],
  savedWidths: Readonly<Record<string, number>>,
  liveDrag: LiveDrag | null,
) {
  const widthByKey = new Map<string, number>();
  const boundsByKey = new Map<string, ColumnBounds>();
  const columns: TableColumn<T>[] = [];
  let tableWidth = 0;

  for (const spec of specs) {
    const minWidth = spec.minWidth ?? DEFAULT_MIN_COLUMN_WIDTH;
    const maxWidth = spec.maxWidth ?? DEFAULT_MAX_COLUMN_WIDTH;
    const rawWidth =
      liveDrag?.key === spec.key ? liveDrag.width : (savedWidths[spec.key] ?? spec.defaultWidth);
    const effectiveWidth = clampColumnWidth(rawWidth, minWidth, maxWidth);
    widthByKey.set(spec.key, effectiveWidth);
    boundsByKey.set(spec.key, { minWidth, maxWidth, defaultWidth: spec.defaultWidth });
    columns.push(toTableColumn(spec, effectiveWidth));
    tableWidth += effectiveWidth;
  }

  return { columns, widthByKey, boundsByKey, tableWidth };
}

/**
 * Builds relaxed pixel-sized columns, an Astryx Table plugin with Excel-style hover/drag
 * resize handles, and the live table/card widths persisted per `tableId`.
 */
export function useResizableTable<T extends Record<string, unknown>>(
  tableId: string,
  specs: readonly ResizableColumnSpec<T>[],
): ResizableTableResult<T> {
  const savedWidths = useTableColumnWidths(tableId);
  const [liveDrag, setLiveDrag] = useState<LiveDrag | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    },
    [],
  );

  const startDrag = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      columnKey: string,
      startWidth: number,
      bounds: ColumnBounds,
    ) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      cleanupDragRef.current?.();
      setLiveDrag({ key: columnKey, width: startWidth });
      cleanupDragRef.current = beginColumnDrag({
        tableId,
        columnKey,
        startWidth,
        bounds,
        event,
        onMoveWidth: (width) => {
          setLiveDrag({ key: columnKey, width });
        },
        onEnd: () => {
          cleanupDragRef.current = null;
          setLiveDrag(null);
        },
      });
    },
    [tableId],
  );

  const { columns, widthByKey, boundsByKey, tableWidth } = useMemo(
    () => resolveColumns(specs, savedWidths, liveDrag),
    [specs, savedWidths, liveDrag],
  );

  const plugin = useMemo<TablePlugin<T>>(
    () => ({
      transformTable(props) {
        return {
          ...props,
          htmlProps: {
            ...props.htmlProps,
            style: {
              ...props.htmlProps.style,
              width: `${String(tableWidth)}px`,
              minWidth: `${String(tableWidth)}px`,
            },
          },
        };
      },
      transformHeaderRow(props) {
        return {
          ...props,
          htmlProps: { ...props.htmlProps, 'data-av-resizable-row': '' } as typeof props.htmlProps,
        };
      },
      transformHeaderCell(props, column, columnIndex, allColumns) {
        if (column.resizable === false) return props;
        const bounds = boundsByKey.get(column.key);
        const width = widthByKey.get(column.key);
        if (bounds === undefined || width === undefined) return props;
        return {
          ...props,
          htmlProps: { ...props.htmlProps, 'data-av-resizable-th': '' } as typeof props.htmlProps,
          overlay: (
            <>
              {props.overlay}
              <ColumnResizeHandle
                tableId={tableId}
                columnKey={column.key}
                header={column.header}
                width={width}
                bounds={bounds}
                isLast={columnIndex === allColumns.length - 1}
                isResizing={liveDrag?.key === column.key}
                onStartDrag={startDrag}
              />
            </>
          ),
        };
      },
    }),
    [tableId, tableWidth, boundsByKey, widthByKey, liveDrag?.key, startDrag],
  );

  return {
    columns,
    plugin,
    tableWidth,
    cardWidth: `calc(${String(tableWidth)}px + 2 * var(--border-width))`,
  };
}

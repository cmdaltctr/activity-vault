// Accessible Excel-style column border drag handle rendered into Astryx TableHeaderCell overlay.
import type {
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';

import {
  clampColumnWidth,
  resetTableColumnWidth,
  setTableColumnWidth,
} from '../lib/table-column-widths';

const KEYBOARD_STEP = 10;
const KEYBOARD_LARGE_STEP = 40;

export interface ColumnBounds {
  minWidth: number;
  maxWidth: number;
  defaultWidth: number;
}

interface ColumnResizeHandleProps {
  tableId: string;
  columnKey: string;
  header: ReactNode;
  width: number;
  bounds: ColumnBounds;
  isLast: boolean;
  isResizing: boolean;
  onStartDrag: (
    event: ReactPointerEvent<HTMLElement>,
    columnKey: string,
    startWidth: number,
    bounds: ColumnBounds,
  ) => void;
}

function headerLabel(header: ReactNode, fallback: string): string {
  return typeof header === 'string' && header.trim() !== '' ? header.trim() : fallback;
}

export function ColumnResizeHandle({
  tableId,
  columnKey,
  header,
  width,
  bounds,
  isLast,
  isResizing,
  onStartDrag,
}: ColumnResizeHandleProps) {
  const label = `Resize ${headerLabel(header, columnKey)} column`;

  const handlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    onStartDrag(event, columnKey, width, bounds);
  };

  const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
    event.stopPropagation();
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    resetTableColumnWidth(tableId, columnKey);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.shiftKey ? KEYBOARD_LARGE_STEP : KEYBOARD_STEP;
    const dir = window.getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const delta = (event.key === 'ArrowRight' ? step : -step) * dir;
      const next = clampColumnWidth(width + delta, bounds.minWidth, bounds.maxWidth);
      setTableColumnWidth(tableId, columnKey, next);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setTableColumnWidth(tableId, columnKey, bounds.minWidth);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      resetTableColumnWidth(tableId, columnKey);
    }
  };

  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={bounds.minWidth}
      aria-valuemax={bounds.maxWidth}
      tabIndex={0}
      title="Drag to resize · Double-click to reset"
      data-av-col-resize-handle=""
      data-av-last={isLast ? 'true' : undefined}
      data-resizing={isResizing ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
    />
  );
}

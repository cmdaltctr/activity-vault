# TDR-013: Relaxed table widths and independent Excel-style column resizing

- **Date:** 2026-12-08
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** ui, astryx, table, layout, localstorage

## Context

Every data table in Activity Vault (`TotalsTable`, `PersonalRecordsTable`, `ActivityTable` and `LapsTable`) stretched across 100% of the wide main content pane. Columns declared with Astryx `proportional(...)` absorbed all leftover horizontal space, leaving wide blank gaps between a short label (`Sport`, `Category`, `Date`) and the numeric columns on the right.

Users also wanted Excel-style hover-and-drag column resizing whose chosen widths survive app restarts.

### Root cause

Inspecting `@astryxdesign/core@0.7.19` revealed two behaviours that conflict with relaxed, independently resizable tables:

1. **Full-width fixed tables:** `BaseTable` applies `width: 100%; table-layout: fixed` to `<table>`, and `Card` inside `VStack` stretches to the full container width. Any `proportional(...)` column receives `width: (p / total) * 100%` and expands to fill the whole pane; even all-`pixel(...)` columns stretch under `width: 100%` when their sum is smaller than the viewport.
2. **Astryx `useTableColumnResize` assumes a full-width table:**
   - `computeColumnWidths` forces the last column to `Math.max(minWidth, tableWidth - sumOthers)` on every move, so shrinking an earlier column inflates the last column during drag.
   - `onUp` omits the last column from `updates`, making the last column unresizable.
   - `resolveColumnMinWidth` locks a `pixel(N)` column's minimum width to `N` unless overridden globally, preventing users from dragging a pixel column narrower than its default.
   - `Card` uses `box-sizing: border-box` with `border-width: var(--border-width)`, so a `Card` sized to `tableWidth` alone clips by `2 * var(--border-width)` and shows a 2 px horizontal scrollbar.

## Decision

1. **Per-table persisted width store (`src/shared/lib/table-column-widths.ts`):**
   - Persist only user-resized overrides per table under `localStorage` key `av.tableColumnWidths.<tableId>` (`totals`, `records`, `activities`, `laps`) using `useSyncExternalStore` with a raw-string snapshot cache and in-memory fallback (matching `use-layout-prefs.ts`).
   - Clamp widths to whole pixels within `[minWidth, maxWidth]` (defaults `64`–`640` px).
2. **Custom Astryx `TablePlugin` (`src/shared/lib/use-resizable-table.tsx` + `src/shared/lib/table-resize.css`):**
   - Give every column a relaxed pixel `defaultWidth` and lower `minWidth` floor.
   - Set `width: <sum>px; minWidth: <sum>px` on `<table>` via `transformTable`, overriding Astryx's `.xh8yej3 { width: 100% }` rule.
   - Return `cardWidth = calc(<sum>px + 2 * var(--border-width))` and wrap standalone tables in `<Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">` so the card hugs the relaxed width and scrolls horizontally only when the sum exceeds the viewport.
   - Inject an accessible `role="separator"` handle into `HeaderCellRenderProps.overlay` on every column (including the last column). Dragging changes only that column and grows or shrinks the table and card live. Double-clicking resets the column to its default width. Keyboard resizing uses `ArrowLeft`/`ArrowRight` (±10 px, `Shift` ±40 px), `Home` (`minWidth`) and `End` (reset).
   - Stop click propagation on the handle so drag release never triggers `useTableSortable` on sortable headers (`LapsTable`).

## Consequences

### Positive

- Tables open at a relaxed natural width with no excessive empty column gaps.
- Every column, including the last column, resizes independently like Excel and persists across app restarts.
- Untouched columns keep following default width updates because only resized keys are stored.

### Negative

- `ColumnResizeHandle.tsx` renders one raw `<span role="separator">` inside `HeaderCellRenderProps.overlay` and `vendor-styles.ts` imports one small stylesheet (`table-resize.css`), which `astryx doctor --built` reports as informational purity warnings (`fail: 0`).

### Neutral

- Tables use `textOverflow="truncate"` so narrow user-resized columns clip with ellipsis instead of wrapping awkwardly across many lines.

## Alternatives Considered

| Option                                     | Rejected because                                                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Astryx built-in `useTableColumnResize`** | Forces full-width redistribution into the last column, cannot resize the last column, and snapshots every untouched column on drag |
| **Card `width="fit-content"`**             | WebKit intrinsic sizing can miscompute width around Astryx's `TableScrollWrapper` (`width: calc(100% + ...); overflow-x: auto`)    |
| **Store column widths in SQLite**          | Adds schema/IPC overhead for per-Mac viewport UI state already handled cleanly by `localStorage` (`av.sidebarCollapsed`, etc.)     |

## How to recognise and handle this again

1. **Symptom:** A table column stretches across empty whitespace on wide monitors, or a table card shows a tiny 2 px horizontal scrollbar when all columns fit.
2. **Diagnose:** Check whether the table uses `proportional(...)` columns or omits `useResizableTable`, or whether its wrapping `Card` uses `width={tableWidth}` without `+ 2 * var(--border-width)`.
3. **Fix:** Define columns as `ResizableColumnSpec<T>[]` with `defaultWidth` and `minWidth`, pass `useResizableTable('<tableId>', specs)` into `<Table plugins={{ columnResize: plugin }} textOverflow="truncate" />`, and size standalone cards with `width={cardWidth} maxWidth="100%"`.

## Revisit triggers

- An upstream `@astryxdesign/core` release adds an independent content-width mode and last-column resizing to `useTableColumnResize`.

## References

- [`table-column-widths.ts`](../../src/shared/lib/table-column-widths.ts)
- [`use-resizable-table.tsx`](../../src/shared/lib/use-resizable-table.tsx)
- [`ColumnResizeHandle.tsx`](../../src/shared/ui/ColumnResizeHandle.tsx)
- [`table-resize.css`](../../src/shared/lib/table-resize.css)
- [`TotalsTable.tsx`](../../src/features/totals/components/TotalsTable.tsx)
- [`PersonalRecordsTable.tsx`](../../src/features/records/components/PersonalRecordsTable.tsx)
- [`ActivityTable.tsx`](../../src/features/activities/components/ActivityTable.tsx)
- [`LapsTable.tsx`](../../src/features/activity/components/LapsTable.tsx)

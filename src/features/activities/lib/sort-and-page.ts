// Pure sorting and pagination helpers for the Activities table.
import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import { sport } from '../../../shared/lib/sports';
import type { FilterOption } from './filters';

type SortField = 'date' | 'sport' | 'distance' | 'duration' | 'heartRate';
type SortDirection = 'desc' | 'asc';

export interface ActivitySort {
  field: SortField;
  direction: SortDirection;
}

export const DEFAULT_SORT: ActivitySort = { field: 'date', direction: 'desc' };
export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 500;
export const CUSTOM_PAGE_SIZE = 'custom';

export const SORT_OPTIONS: FilterOption[] = [
  { value: 'date', label: 'Date' },
  { value: 'distance', label: 'Distance' },
  { value: 'duration', label: 'Duration' },
  { value: 'heartRate', label: 'Avg HR' },
  { value: 'sport', label: 'Sport' },
];

export const PAGE_SIZE_OPTIONS: FilterOption[] = [
  { value: '5', label: '5 rows' },
  { value: '10', label: '10 rows' },
  { value: '15', label: '15 rows' },
  { value: '20', label: '20 rows' },
  { value: '25', label: '25 rows' },
  { value: '50', label: '50 rows' },
  { value: CUSTOM_PAGE_SIZE, label: 'Custom' },
];

export function isSortField(value: string): value is SortField {
  return (
    value === 'date' ||
    value === 'sport' ||
    value === 'distance' ||
    value === 'duration' ||
    value === 'heartRate'
  );
}

export function clampPageSize(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_PAGE_SIZE;
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.round(raw)));
}

export function resolvePageSize(mode: string, customSize: number): number {
  if (mode === CUSTOM_PAGE_SIZE) return clampPageSize(customSize);
  const parsed = Number(mode);
  return clampPageSize(parsed);
}

function numericValue(row: ActivityRow, field: Exclude<SortField, 'sport'>): number | null {
  switch (field) {
    case 'date':
      return row.startTimeUtc + row.utcOffsetS;
    case 'distance':
      return row.distance !== null && row.distance > 0 ? row.distance : null;
    case 'duration':
      return row.movingTime;
    case 'heartRate':
      return row.avgHeartRate;
  }
}

function compareNullable(a: number | null, b: number | null, dir: number): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

/** Sorts activities using raw numeric or local-time values, keeping missing values last. */
export function sortActivities(rows: ActivityRow[], sort: ActivitySort): ActivityRow[] {
  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const cmp =
      sort.field === 'sport'
        ? sport(a.sport).name.localeCompare(sport(b.sport).name) * dir
        : compareNullable(numericValue(a, sort.field), numericValue(b, sort.field), dir);
    return cmp !== 0 ? cmp : b.id - a.id;
  });
}

interface PageSlice<T> {
  items: T[];
  page: number;
  totalPages: number;
  start: number;
  end: number;
  total: number;
}

/** Returns the visible page slice, clamping out-of-range page numbers cleanly. */
export function paginateRows<T>(rows: T[], requestedPage: number, pageSize: number): PageSlice<T> {
  const size = clampPageSize(pageSize);
  const total = rows.length;
  if (total === 0) {
    return { items: [], page: 1, totalPages: 1, start: 0, end: 0, total: 0 };
  }
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.max(1, Math.min(totalPages, requestedPage));
  const offset = (page - 1) * size;
  const items = rows.slice(offset, offset + size);
  return {
    items,
    page,
    totalPages,
    start: offset + 1,
    end: offset + items.length,
    total,
  };
}

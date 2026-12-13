// Pure sorting and pagination helpers for the Activities table. Both act on list entries, so
// a multisport group sorts as one row by its own values and is never split across pages
// (add-multisport-activities D9).
import { multisportName, sport } from '../../../shared/lib/sports';
import type { FilterOption } from './filters';
import type { ListEntry } from './group-rows';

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

/** The values an entry sorts by: an activity's own, or a group's summed ones. */
interface SortKey {
  id: number;
  startTimeUtc: number;
  utcOffsetS: number;
  distance: number | null;
  movingTime: number | null;
  avgHeartRate: number | null;
  name: string;
}

function sortKey(entry: ListEntry): SortKey {
  if (entry.type === 'group') return { ...entry.group, name: multisportName(entry.group.kind) };
  return { ...entry.row, name: sport(entry.row.sport).name };
}

function numericValue(key: SortKey, field: Exclude<SortField, 'sport'>): number | null {
  switch (field) {
    case 'date':
      return key.startTimeUtc + key.utcOffsetS;
    case 'distance':
      return key.distance !== null && key.distance > 0 ? key.distance : null;
    case 'duration':
      return key.movingTime;
    case 'heartRate':
      return key.avgHeartRate;
  }
}

function compareNullable(a: number | null, b: number | null, dir: number): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

/** Sorts list entries using raw numeric or local-time values, keeping missing values last. */
export function sortActivities(entries: ListEntry[], sort: ActivitySort): ListEntry[] {
  const dir = sort.direction === 'asc' ? 1 : -1;
  const keyed = entries.map((entry) => ({ entry, key: sortKey(entry) }));
  keyed.sort(({ key: a }, { key: b }) => {
    const cmp =
      sort.field === 'sport'
        ? a.name.localeCompare(b.name) * dir
        : compareNullable(numericValue(a, sort.field), numericValue(b, sort.field), dir);
    return cmp !== 0 ? cmp : b.id - a.id;
  });
  return keyed.map(({ entry }) => entry);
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

// State and data of the Activities page (task 8.1): filters, sort, rows per page, pagination,
// and matching rows. Every query key starts with the profile, so imports and rebuilds refresh it.
import type { DateRange } from '@astryxdesign/core/DateRangeInput';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { listActivities, listSports, listYears } from '../../../ipc/queries';
import {
  ALL,
  NO_FILTERS,
  isFiltered,
  sportOptions,
  toActivityFilter,
  yearOptions,
  type FilterOption,
  type ListFilters,
} from '../lib/filters';
import { toListRow, type ListRow } from '../lib/rows';
import {
  clampPageSize,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SORT,
  isSortField,
  paginateRows,
  resolvePageSize,
  sortActivities,
  type ActivitySort,
} from '../lib/sort-and-page';

export interface ActivityList {
  filters: ListFilters;
  /** Takes a Selector value: a sport key, or `ALL`. */
  setSport: (value: string | null) => void;
  /** Takes a Selector value: a year, or `ALL`. */
  setYear: (value: string | null) => void;
  setRange: (range: DateRange | null) => void;
  clearFilters: () => void;
  isFiltered: boolean;
  sportOptions: FilterOption[];
  yearOptions: FilterOption[];
  sort: ActivitySort;
  setSortField: (value: string | null) => void;
  toggleSortDirection: () => void;
  pageSizeMode: string;
  setPageSizeMode: (value: string | null) => void;
  customPageSize: number;
  setCustomPageSize: (value: number) => void;
  page: number;
  totalPages: number;
  start: number;
  end: number;
  totalCount: number;
  setPage: (page: number) => void;
  /** Visible page rows; `undefined` until the first list arrives. */
  rows: ListRow[] | undefined;
  /** The first failed read, with a message the user can act on. */
  error: Error | null;
}

const fromSelector = (value: string | null): string | null => (value === ALL ? null : value);

function useTableViewState() {
  const [sort, setSort] = useState<ActivitySort>(DEFAULT_SORT);
  const [pageSizeMode, setPageSizeModeState] = useState<string>(String(DEFAULT_PAGE_SIZE));
  const [customPageSize, setCustomPageSizeState] = useState<number>(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);

  const resetPage = () => {
    setPage(1);
  };

  const setSortField = (value: string | null) => {
    if (value === null || !isSortField(value)) return;
    setSort((current) => ({
      field: value,
      direction: value === 'sport' ? 'asc' : current.direction,
    }));
    resetPage();
  };

  const toggleSortDirection = () => {
    setSort((current) => ({
      ...current,
      direction: current.direction === 'desc' ? 'asc' : 'desc',
    }));
    resetPage();
  };

  const setPageSizeMode = (value: string | null) => {
    if (value === null) return;
    setPageSizeModeState(value);
    resetPage();
  };

  const setCustomPageSize = (value: number) => {
    setCustomPageSizeState(clampPageSize(value));
    resetPage();
  };

  return {
    sort,
    setSortField,
    toggleSortDirection,
    pageSizeMode,
    setPageSizeMode,
    customPageSize,
    setCustomPageSize,
    pageSize: resolvePageSize(pageSizeMode, customPageSize),
    page,
    setPage,
    resetPage,
  };
}

export function useActivityList(profileId: string): ActivityList {
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS);
  const table = useTableViewState();

  const filter = toActivityFilter(filters);

  const activities = useQuery({
    queryKey: ['profile', profileId, 'activities', filter],
    queryFn: () => listActivities(filter),
    // Keep the old rows on screen while a new filter loads, so the table does not flash.
    placeholderData: keepPreviousData,
  });
  const sports = useQuery({ queryKey: ['profile', profileId, 'sports'], queryFn: listSports });
  const years = useQuery({ queryKey: ['profile', profileId, 'years'], queryFn: listYears });

  const sliced = useMemo(() => {
    if (activities.data === undefined) return undefined;
    const sorted = sortActivities(activities.data, table.sort);
    const paged = paginateRows(sorted, table.page, table.pageSize);
    return { ...paged, rows: paged.items.map(toListRow) };
  }, [activities.data, table.sort, table.page, table.pageSize]);

  return {
    filters,
    setSport: (value) => {
      setFilters((current) => ({ ...current, sport: fromSelector(value) }));
      table.resetPage();
    },
    setYear: (value) => {
      const year = fromSelector(value);
      setFilters((current) => ({ ...current, year: year === null ? null : Number(year) }));
      table.resetPage();
    },
    setRange: (range) => {
      setFilters((current) => ({ ...current, range }));
      table.resetPage();
    },
    clearFilters: () => {
      setFilters(NO_FILTERS);
      table.resetPage();
    },
    isFiltered: isFiltered(filters),
    sportOptions: sportOptions(sports.data ?? []),
    yearOptions: yearOptions(years.data ?? []),
    sort: table.sort,
    setSortField: table.setSortField,
    toggleSortDirection: table.toggleSortDirection,
    pageSizeMode: table.pageSizeMode,
    setPageSizeMode: table.setPageSizeMode,
    customPageSize: table.customPageSize,
    setCustomPageSize: table.setCustomPageSize,
    page: sliced?.page ?? 1,
    totalPages: sliced?.totalPages ?? 1,
    start: sliced?.start ?? 0,
    end: sliced?.end ?? 0,
    totalCount: sliced?.total ?? 0,
    setPage: table.setPage,
    rows: sliced?.rows,
    error: activities.error ?? sports.error ?? years.error,
  };
}

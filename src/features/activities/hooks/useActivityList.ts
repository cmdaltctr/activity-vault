// State and data of the activity list page (task 8.1): the filters the user picked, the
// matching rows and the filter choices. Every query key starts with the profile, so an
// import or rebuild that invalidates `['profile', profileId]` refreshes the list.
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
  /** `undefined` until the first list arrives. */
  rows: ListRow[] | undefined;
  /** The first failed read, with a message the user can act on. */
  error: Error | null;
}

const fromSelector = (value: string | null): string | null => (value === ALL ? null : value);

export function useActivityList(profileId: string): ActivityList {
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS);
  const filter = toActivityFilter(filters);

  const activities = useQuery({
    queryKey: ['profile', profileId, 'activities', filter],
    queryFn: () => listActivities(filter),
    // Keep the old rows on screen while a new filter loads, so the table does not flash.
    placeholderData: keepPreviousData,
  });
  const sports = useQuery({ queryKey: ['profile', profileId, 'sports'], queryFn: listSports });
  const years = useQuery({ queryKey: ['profile', profileId, 'years'], queryFn: listYears });

  const rows = useMemo(() => activities.data?.map(toListRow), [activities.data]);

  return {
    filters,
    setSport: (value) => {
      setFilters((current) => ({ ...current, sport: fromSelector(value) }));
    },
    setYear: (value) => {
      const year = fromSelector(value);
      setFilters((current) => ({ ...current, year: year === null ? null : Number(year) }));
    },
    setRange: (range) => {
      setFilters((current) => ({ ...current, range }));
    },
    clearFilters: () => {
      setFilters(NO_FILTERS);
    },
    isFiltered: isFiltered(filters),
    sportOptions: sportOptions(sports.data ?? []),
    yearOptions: yearOptions(years.data ?? []),
    rows,
    error: activities.error ?? sports.error ?? years.error,
  };
}

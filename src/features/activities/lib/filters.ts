// Filter state of the activity list (spec activity-list: "Filter by sport", "Filter by
// year") and its conversion to the `list_activities` filter. The set filters combine
// with AND in vault-core.
import type { DateRange } from '@astryxdesign/core/DateRangeInput';

import type { ActivityFilter } from '../../../ipc/bindings/ActivityFilter';
import { sportName } from '../../../shared/lib/sports';

/** The Selector value for "All sports" and "All years". No sport key or year is "all". */
export const ALL = 'all';

/** What the user picked. `null` means no filter on that field. */
export interface ListFilters {
  sport: string | null;
  year: number | null;
  /** Local days, both included (`YYYY-MM-DD`). */
  range: DateRange | null;
}

export const NO_FILTERS: ListFilters = { sport: null, year: null, range: null };

/** One Selector option. */
export interface FilterOption {
  value: string;
  label: string;
}

/** The `list_activities` filter: only the fields the user set. */
export function toActivityFilter(filters: ListFilters): ActivityFilter {
  const filter: ActivityFilter = {};
  if (filters.sport !== null) filter.sport = filters.sport;
  if (filters.year !== null) filter.year = filters.year;
  if (filters.range !== null) {
    filter.from = filters.range.start;
    filter.to = filters.range.end;
  }
  return filter;
}

/** True when any filter is set, so an empty list means "no match", not "no activities". */
export function isFiltered(filters: ListFilters): boolean {
  return filters.sport !== null || filters.year !== null || filters.range !== null;
}

/** "All sports", then the profile's own sports by display name. */
export function sportOptions(keys: string[]): FilterOption[] {
  const sports = keys
    .map((key) => ({ value: key, label: sportName(key) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
  return [{ value: ALL, label: 'All sports' }, ...sports];
}

/** "All years", then the profile's years, newest first. */
export function yearOptions(years: number[]): FilterOption[] {
  const newestFirst = [...years].sort((a, b) => b - a);
  return [
    { value: ALL, label: 'All years' },
    ...newestFirst.map((year) => ({ value: String(year), label: String(year) })),
  ];
}
